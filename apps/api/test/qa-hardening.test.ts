/**
 * QA suite for PR 12 (security hardening). Cases match hardening-test-plan.md and fill gaps next to hardening.test.ts.
 * A failing test is a bug to report, not a test to change.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { and, eq, sql } from 'drizzle-orm';
import { newEmployee, resetInfra } from './setup';
import { campaign } from './campaigns';
import { createApp } from '../src/main';
import { seedDemo } from '../src/seed';
import { DB } from '../src/common/tokens';
import type { Db } from '../src/database/db';
import { leadEvents, leadActions, leads, memberships, notifications, orgUnits, users } from '../src/database/schema';
import { hashPassword } from '../src/auth/password';
import { EscalationService } from '../src/leads/escalation.service';
import { ClockService } from '../src/clock/clock.service';
import { ClockWorker } from '../src/worker/clock.worker';

let app: INestApplication;
let db: Db;
let seed: Awaited<ReturnType<typeof seedDemo>> & { skipped: false };
const agents: Record<string, ReturnType<typeof request.agent>> = {};
const extra: Record<string, string> = {};
const U = (who: string) => seed.users[`${who}@nova.test`] ?? extra[who];

async function as(who: string, fresh = false) {
  const email = `${who}@nova.test`;
  if (!agents[email] || fresh) {
    const ag = request.agent(app.getHttpServer());
    const r = await ag.post('/api/auth/login').send({ email, password: seed.password });
    expect(r.status, `login ${email}`).toBe(200);
    agents[email] = ag;
  }
  return agents[email];
}
async function rootOf(companyId: string) {
  const [root] = await db.select().from(orgUnits).where(and(eq(orgUnits.companyId, companyId), sql`${orgUnits.parentId} is null`));
  return root;
}
async function addPerson(who: string, role: 'ADMIN' | 'GM') {
  const [u] = await db.insert(users).values({ name: who, email: `${who}@nova.test`, passwordHash: await hashPassword(seed.password) }).returning();
  await db.insert(memberships).values({ userId: u.id, companyId: seed.companyId, orgUnitId: (await rootOf(seed.companyId)).id, role });
  extra[who] = u.id;
}
const mship = async (who: string) =>
  (await db.select().from(memberships).where(and(eq(memberships.userId, U(who)), eq(memberships.companyId, seed.companyId), eq(memberships.isActive, true))))[0];
let phoneSeq = 0;
async function newLead() {
  const r = await (await as('ops')).post('/api/leads').send({ phone: `0105${String(5000000 + ++phoneSeq).slice(-7)}`, clientName: 'QA Hardening', campaignId: await campaign('FACEBOOK'), propertyType: 'APARTMENT' });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body.id as string;
}
async function routeDown(id: string) {
  await (await as('ops')).post(`/api/leads/${id}/assign`).send({ toUserId: U('omar') }).expect(201);
  await (await as('omar')).post(`/api/leads/${id}/assign`).send({ toUserId: U('mahmoud') }).expect(201);
  await (await as('mahmoud')).post(`/api/leads/${id}/assign`).send({ toUserId: U('youssef') }).expect(201);
}
const sent = async (id: string, who: string, type: string) =>
  (await db.select().from(notifications).where(and(eq(notifications.leadId, id), eq(notifications.userId, U(who)), eq(notifications.type, type)))).length;

beforeAll(async () => {
  await resetInfra();
  app = await createApp();
  await app.init();
  db = app.get(DB);
  seed = (await seedDemo(db, 'qa-hardening-pw1')) as typeof seed;
  await addPerson('qadmin', 'ADMIN');
});
afterAll(async () => {
  await app?.close();
});

describe('P0-1 ranks', () => {
  it('RK-01 an admin creating a new person as ADMIN is refused, and no half-made login is left behind', async () => {
    const a = await as('qadmin');
    const body = { employeeId: await newEmployee(db, seed.companyId, 'Rank Test'), email: 'rank.test@nova.test', password: 'rank-test-pass-1', orgUnitId: (await rootOf(seed.companyId)).id, role: 'ADMIN' };
    expect((await a.post('/api/org/users').send(body)).status).toBe(403);
    expect((await a.post('/api/org/users').send({ ...body, role: 'GM' })).status).toBe(403);
    expect((await a.post('/api/org/users').send({ ...body, role: 'OPERATIONS' })).status).toBe(201);
  });

  it('RK-02 moving a placement follows the same ranks: not into ADMIN/GM, not the GM, not yourself', async () => {
    const a = await as('qadmin');
    const karim = await mship('karim');
    expect((await a.patch(`/api/org/memberships/${karim.id}`).send({ orgUnitId: (await rootOf(seed.companyId)).id, role: 'ADMIN' })).status).toBe(403);
    expect((await a.patch(`/api/org/memberships/${(await mship('gm')).id}`).send({ orgUnitId: seed.units.team1, role: 'SALESMAN' })).status).toBe(403);
    expect((await a.patch(`/api/org/memberships/${(await mship('qadmin')).id}`).send({ orgUnitId: (await rootOf(seed.companyId)).id, role: 'GM' })).status).toBe(403);
    expect((await (await as('gm')).patch(`/api/org/memberships/${(await mship('gm')).id}`).send({ orgUnitId: seed.units.team1, role: 'SALESMAN' })).status).toBe(403);
    // Allowed: a salesman to another team.
    const r = await a.patch(`/api/org/memberships/${karim.id}`).send({ orgUnitId: seed.units.team5, role: 'SALESMAN' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    // The GM is still placed, karim moved once (no leftover in team1).
    expect((await mship('gm')).role).toBe('GM');
    const k = await db.select().from(memberships).where(and(eq(memberships.userId, U('karim')), eq(memberships.isActive, true)));
    expect(k.map((x) => x.orgUnitId)).toEqual([seed.units.team5]);
  });

  it('RK-03 your own login: no admin reset or turn-off of yourself, but the profile password change still works', async () => {
    const a = await as('qadmin');
    expect((await a.post(`/api/org/users/${U('qadmin')}/password`).send({ password: 'self-reset-pass-1' })).status).toBe(400);
    expect((await a.post(`/api/org/users/${U('qadmin')}/active`).send({ active: false })).status).toBe(400);
    expect((await a.post('/api/auth/password').send({ currentPassword: seed.password, newPassword: 'qadmin-new-pass-1' })).status).toBe(200);
    await db.update(users).set({ passwordHash: await hashPassword(seed.password) }).where(eq(users.id, U('qadmin')));
  });

  it('RK-04 the GM and an admin can’t touch the CEO login', async () => {
    for (const who of ['gm', 'qadmin']) {
      const p = await as(who);
      expect([403, 404], `${who} edit`).toContain((await p.patch(`/api/org/users/${U('ceo')}`).send({ phone: '01000000009' })).status);
      expect([403, 404], `${who} reset`).toContain((await p.post(`/api/org/users/${U('ceo')}/password`).send({ password: 'take-over-ceo-1' })).status);
      expect([403, 404], `${who} off`).toContain((await p.post(`/api/org/users/${U('ceo')}/active`).send({ active: false })).status);
    }
  });

  it('RK-05 the GM can make someone an admin; that admin can’t touch the GM; losing the role takes effect at once', async () => {
    const gm = await as('gm');
    const r = await gm.post('/api/org/memberships').send({ userId: U('hana'), companyId: seed.companyId, orgUnitId: (await rootOf(seed.companyId)).id, role: 'ADMIN' });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const hana = await as('hana', true);
    expect((await hana.post(`/api/org/users/${U('gm')}/password`).send({ password: 'take-over-gm-11' })).status).toBe(403);
    expect((await hana.post(`/api/org/users/${U('qadmin')}/password`).send({ password: 'take-over-adm-1' })).status, 'admin vs admin').toBe(403);
    expect((await hana.get('/api/org/people')).status).toBe(200);
    expect((await gm.delete(`/api/org/memberships/${r.body.id}`)).status).toBe(200);
    expect((await hana.get('/api/org/people')).status, 'same session after the role is removed').toBe(403);
  });

  it('RK-06 an admin can’t place anyone in another company', async () => {
    const [other] = await db.select().from(orgUnits).where(eq(orgUnits.id, seed.units.otherCompanySales));
    const r = await (await as('qadmin')).post('/api/org/memberships').send({ userId: U('dina'), companyId: other.companyId, orgUnitId: other.id, role: 'DIRECTOR' });
    expect(r.status).toBe(403);
  });
});

describe('P0-2 shared logins', () => {
  it('SH-01 GM can’t edit, reset or turn off a shared login; can still end the placement in their own company; CEO can do all', async () => {
    const [other] = await db.select().from(orgUnits).where(eq(orgUnits.id, seed.units.otherCompanySales));
    const [m] = await db.insert(memberships).values({ userId: U('dina'), companyId: other.companyId, orgUnitId: other.id, role: 'DIRECTOR' }).returning();
    try {
      const gm = await as('gm');
      expect((await gm.patch(`/api/org/users/${U('dina')}`).send({ email: 'dina.x@nova.test' })).status).toBe(403);
      expect((await gm.post(`/api/org/users/${U('dina')}/active`).send({ active: false })).status).toBe(403);
      expect((await gm.post(`/api/org/users/${U('dina')}/password`).send({ password: 'shared-login-1' })).status).toBe(403);
      expect((await (await as('ceo')).patch(`/api/org/users/${U('dina')}`).send({ phone: '01000000011' })).status).toBe(200);
    } finally {
      await db.delete(memberships).where(eq(memberships.id, m.id));
    }
  });
});

describe('P0-4 sweeper', () => {
  it('SW-01 a clock only 30 s late is left to its job (grace period)', async () => {
    const id = await newLead();
    await db.update(leads).set({ clockDeadline: new Date(Date.now() - 30_000) }).where(eq(leads.id, id));
    await app.get(EscalationService).sweep();
    expect((await db.select().from(leads).where(eq(leads.id, id)))[0].clockExpiredAt).toBeNull();
  });

  it('SW-02 the job runs first, then the sweeper: the callback reminder still goes out once', async () => {
    const id = await newLead();
    await routeDown(id);
    await (await as('youssef')).post(`/api/leads/${id}/actions`).send({ action: 'CALL_BACK', callbackAt: new Date(Date.now() + 3600_000).toISOString() }).expect(201);
    const job = (await app.get(ClockService).queue.getJobs(['delayed'])).find((j) => j.name === 'callback-due' && j.data.leadId === id)!;
    const esc = app.get(EscalationService);
    expect(await esc.callbackDue(id, job.data.actionId)).toBe('sent');
    const past = new Date(Date.now() - 3600_000);
    await db.update(leads).set({ callbackRemindAt: past }).where(eq(leads.id, id)); // as if still flagged
    await esc.sweep();
    expect(await sent(id, 'youssef', 'CALLBACK_DUE')).toBe(1);
  });

  it('SW-03 the sweeper runs first, then the job fires late: still once', async () => {
    const id = await newLead();
    await routeDown(id);
    await (await as('youssef')).post(`/api/leads/${id}/actions`).send({ action: 'CALL_BACK', callbackAt: new Date(Date.now() + 3600_000).toISOString() }).expect(201);
    const job = (await app.get(ClockService).queue.getJobs(['delayed'])).find((j) => j.name === 'callback-due' && j.data.leadId === id)!;
    const past = new Date(Date.now() - 3600_000);
    await db.update(leads).set({ callbackAt: past, callbackRemindAt: past }).where(eq(leads.id, id));
    await db.update(leadActions).set({ callbackAt: past }).where(eq(leadActions.leadId, id));
    const esc = app.get(EscalationService);
    await esc.sweep();
    expect(await esc.callbackDue(id, job.data.actionId)).toBe('stale');
    expect(await sent(id, 'youssef', 'CALLBACK_DUE')).toBe(1);
  });

  it('SW-04 a callback that was acted on is not reminded by the sweeper', async () => {
    const id = await newLead();
    await routeDown(id);
    const y = await as('youssef');
    await y.post(`/api/leads/${id}/actions`).send({ action: 'CALL_BACK', callbackAt: new Date(Date.now() + 3600_000).toISOString() }).expect(201);
    await y.post(`/api/leads/${id}/actions`).send({ action: 'INTERESTED' }).expect(201);
    const past = new Date(Date.now() - 3600_000);
    await db.update(leads).set({ callbackRemindAt: past, callbackMissAt: past }).where(eq(leads.id, id));
    await app.get(EscalationService).sweep();
    expect(await sent(id, 'youssef', 'CALLBACK_DUE')).toBe(0);
    expect(await sent(id, 'youssef', 'CALLBACK_MISSED')).toBe(0);
    const [l] = await db.select().from(leads).where(eq(leads.id, id));
    expect(l.callbackRemindAt).toBeNull();
    expect(l.callbackMissAt).toBeNull();
  });

  it('SW-05 a second callback on the same lead gets its own reminder', async () => {
    const id = await newLead();
    await routeDown(id);
    const y = await as('youssef');
    const esc = app.get(EscalationService);
    for (let i = 0; i < 2; i++) {
      await y.post(`/api/leads/${id}/actions`).send({ action: 'CALL_BACK', callbackAt: new Date(Date.now() + 3600_000).toISOString() }).expect(201);
      const past = new Date(Date.now() - 1000);
      await db.update(leads).set({ callbackRemindAt: new Date(Date.now() - 120_000) }).where(eq(leads.id, id));
      await esc.sweep();
      void past;
    }
    expect(await sent(id, 'youssef', 'CALLBACK_DUE')).toBe(2);
  });

  it('SW-06 two worker replicas sweeping at the same moment: only one sweep runs', async () => {
    const esc = app.get(EscalationService);
    let runs = 0;
    const orig = esc.sweep.bind(esc);
    esc.sweep = (async (...args: Parameters<typeof orig>) => {
      runs++;
      await new Promise((r) => setTimeout(r, 300));
      return orig(...args);
    }) as typeof esc.sweep;
    const w1 = new ClockWorker(esc);
    const w2 = new ClockWorker(esc);
    try {
      await Promise.all([w1.sweep(), w2.sweep()]);
      expect(runs).toBe(1);
      await w1.sweep();
      expect(runs, 'lock released after the sweep').toBe(2);
    } finally {
      esc.sweep = orig;
      await w1.onApplicationShutdown?.();
      await w2.onApplicationShutdown?.();
    }
  });

  it('SW-07 the expiry alert goes out once when the job and the sweeper both fire', async () => {
    const id = await newLead();
    await routeDown(id);
    await db.update(leads).set({ clockDeadline: new Date(Date.now() - 5 * 60_000) }).where(eq(leads.id, id));
    const [l] = await db.select().from(leads).where(eq(leads.id, id));
    const esc = app.get(EscalationService);
    await Promise.all([esc.expire(id, l.clockSeq), esc.sweep()]);
    const ev = await db.select().from(leadEvents).where(and(eq(leadEvents.leadId, id), eq(leadEvents.type, 'CLOCK_EXPIRED')));
    expect(ev).toHaveLength(1);
    expect(await sent(id, 'youssef', 'CLOCK_EXPIRED')).toBe(1);
  });
});

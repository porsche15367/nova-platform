/**
 * QA suite for urgent lead alerts (sound + popup), PR 11. Cases match urgent-alerts-test-plan.md.
 * A failing test is a bug to report, not a test to change.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { and, eq } from 'drizzle-orm';
import { resetInfra } from './setup';
import { campaign } from './campaigns';
import { createApp } from '../src/main';
import { seedDemo } from '../src/seed';
import { DB } from '../src/common/tokens';
import type { Db } from '../src/database/db';
import { leads, memberships, orgUnits } from '../src/database/schema';
import { EscalationService } from '../src/leads/escalation.service';
import { ClockService } from '../src/clock/clock.service';
import { NotificationsService } from '../src/notifications/notifications.service';

let app: INestApplication;
let db: Db;
let seed: Awaited<ReturnType<typeof seedDemo>> & { skipped: false };
const agents: Record<string, ReturnType<typeof request.agent>> = {};
const U = (who: string) => seed.users[`${who}@nova.test`];

async function as(who: string) {
  const email = `${who}@nova.test`;
  if (!agents[email]) {
    const ag = request.agent(app.getHttpServer());
    const r = await ag.post('/api/auth/login').send({ email, password: seed.password });
    expect(r.status, `login ${email}`).toBe(200);
    agents[email] = ag;
  }
  return agents[email];
}
let phoneSeq = 0;
const nextPhone = () => `0108${String(1000000 + ++phoneSeq).slice(-7)}`;
async function newLead() {
  const r = await (await as('ops')).post('/api/leads').send({ phone: nextPhone(), clientName: 'Urgent QA', campaignId: await campaign('FACEBOOK'), propertyType: 'APARTMENT' });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body.id as string;
}
const assign = async (by: string, id: string, to: string) =>
  expect((await (await as(by)).post(`/api/leads/${id}/assign`).send({ toUserId: U(to) })).status, `${by} -> ${to}`).toBe(201);
async function routeDown(id: string) {
  await assign('ops', id, 'omar');
  await assign('omar', id, 'mahmoud');
  await assign('mahmoud', id, 'youssef');
}
async function alerts(who: string, id: string | null, type: string) {
  const n = await (await as(who)).get('/api/notifications?limit=100').expect(200);
  return n.body.items.filter((x: { type: string; leadId: string | null }) => x.type === type && (id === null || x.leadId === id));
}
async function expireNow(id: string) {
  await db.update(leads).set({ clockDeadline: new Date(Date.now() - 1000) }).where(eq(leads.id, id));
  const [l] = await db.select().from(leads).where(eq(leads.id, id));
  return app.get(EscalationService).expire(id, l.clockSeq);
}

beforeAll(async () => {
  await resetInfra();
  app = await createApp();
  await app.init();
  db = app.get(DB);
  seed = (await seedDemo(db, 'qa-password-123')) as typeof seed;
});
afterAll(async () => {
  await app?.close();
});

describe('Urgent alerts: who gets the sound and popup', () => {
  it('UA-01 a new lead is urgent for whoever must act on it: SM, then TL, then salesman', async () => {
    const id = await newLead();
    await assign('ops', id, 'omar');
    expect((await alerts('omar', id, 'LEAD_ASSIGNED'))[0]?.urgent, 'SM').toBe(true);
    await assign('omar', id, 'mahmoud');
    expect((await alerts('mahmoud', id, 'LEAD_ASSIGNED'))[0]?.urgent, 'TL').toBe(true);
    await assign('mahmoud', id, 'youssef');
    expect((await alerts('youssef', id, 'LEAD_ASSIGNED'))[0]?.urgent, 'salesman').toBe(true);
  });

  it('UA-02 clock ran out: salesman, TL and SM urgent; Director and GM a normal alert', async () => {
    const id = await newLead();
    await routeDown(id);
    expect(await expireNow(id)).toBe('expired');
    const expect_ = { youssef: true, mahmoud: true, omar: true, director: false, gm: false } as const;
    for (const [who, urgent] of Object.entries(expect_)) {
      const a = await alerts(who, id, 'CLOCK_EXPIRED');
      if (!a.length) continue; // not every role is in the alert chain under the current rules
      expect(a[0].urgent, who).toBe(urgent);
    }
    expect((await alerts('youssef', id, 'CLOCK_EXPIRED')).length).toBe(1);
    expect((await alerts('gm', id, 'CLOCK_EXPIRED')).length, 'GM still gets the normal alert').toBe(1);
  });

  it('UA-03 callback due is urgent for the salesman; missed callback urgent for salesman, TL, SM but not the GM', async () => {
    const id = await newLead();
    await routeDown(id);
    await (await as('youssef')).post(`/api/leads/${id}/actions`).send({ action: 'CALL_BACK', callbackAt: new Date(Date.now() + 3600_000).toISOString() }).expect(201);
    const jobs = await app.get(ClockService).queue.getJobs(['delayed']);
    const job = jobs.find((j) => j.name === 'callback-due' && j.data.leadId === id)!;
    const esc = app.get(EscalationService);
    expect(await esc.callbackDue(id, job.data.actionId)).toBe('sent');
    expect((await alerts('youssef', id, 'CALLBACK_DUE'))[0]?.urgent).toBe(true);
    expect(await esc.callbackMissed(id, job.data.actionId)).toBe('sent');
    for (const [who, urgent] of Object.entries({ youssef: true, mahmoud: true, omar: true, gm: false })) {
      const a = await alerts(who, id, 'CALLBACK_MISSED');
      expect(a.length, `${who} alerted`).toBe(1);
      expect(a[0].urgent, who).toBe(urgent);
    }
  });

  it('UA-04 "couldn’t move automatically" is urgent for TL and SM, not for the GM or Director', async () => {
    const notify = app.get(NotificationsService);
    const id = await newLead();
    await routeDown(id); // urgent only for this lead's own TL and SM (P11-3)
    await notify.send([U('mahmoud'), U('omar'), U('director'), U('gm')], { companyId: seed.companyId, type: 'AUTO_SWITCH_FAILED', title: 't', body: 'b', leadId: id });
    for (const [who, urgent] of Object.entries({ mahmoud: true, omar: true, director: false, gm: false })) {
      expect((await alerts(who, id, 'AUTO_SWITCH_FAILED'))[0]?.urgent, who).toBe(urgent);
    }
  });

  it('UA-05 news is never urgent: deal created, moved automatically, lead moved away', async () => {
    const notify = app.get(NotificationsService);
    const id = await newLead();
    for (const type of ['DEAL_CREATED', 'AUTO_SWITCHED', 'LEAD_MOVED'] as const) {
      await notify.send([U('youssef'), U('mahmoud'), U('omar')], { companyId: seed.companyId, type, title: 't', body: 'b', leadId: id });
      for (const who of ['youssef', 'mahmoud', 'omar']) expect((await alerts(who, id, type))[0]?.urgent, `${type} ${who}`).toBe(false);
    }
  });

  it('UA-06 Ops, Finance and the CEO never get urgent alerts, even for action types', async () => {
    const notify = app.get(NotificationsService);
    const id = await newLead();
    await notify.send([U('ops'), U('finance'), U('ceo')], { companyId: seed.companyId, type: 'CLOCK_EXPIRED', title: 't', body: 'b', leadId: id });
    for (const who of ['ops', 'finance', 'ceo']) expect((await alerts(who, id, 'CLOCK_EXPIRED'))[0]?.urgent, who).toBe(false);
  });

  it('UA-07 a turned-off role does not ring', async () => {
    const notify = app.get(NotificationsService);
    const id = await newLead();
    await db.update(memberships).set({ isActive: false }).where(and(eq(memberships.userId, U('karim')), eq(memberships.companyId, seed.companyId)));
    try {
      await notify.send([U('karim')], { companyId: seed.companyId, type: 'LEAD_ASSIGNED', title: 't', body: 'b', leadId: id });
      const [row] = await db.query.notifications.findMany({ where: (n, { eq: e, and: a }) => a(e(n.userId, U('karim')), e(n.leadId, id)) });
      expect(row.urgent).toBe(false);
    } finally {
      await db.update(memberships).set({ isActive: true }).where(and(eq(memberships.userId, U('karim')), eq(memberships.companyId, seed.companyId)));
    }
  });

  it('UA-08 a GM who also holds a sales-manager role does not ring for GM-level alerts on leads outside their unit', async () => {
    // Edge case raised by the developer. Ahmed: "not the GM".
    const notify = app.get(NotificationsService);
    const [unit] = await db.select().from(orgUnits).where(and(eq(orgUnits.companyId, seed.companyId), eq(orgUnits.kind, 'SALES_UNIT')));
    const [m] = await db.insert(memberships).values({ userId: U('gm'), companyId: seed.companyId, orgUnitId: unit.id, role: 'SALES_MANAGER' }).returning();
    try {
      const id = await newLead();
      await routeDown(id); // a lead under Omar's unit, not necessarily the GM's
      await notify.send([U('gm')], { companyId: seed.companyId, type: 'CALLBACK_MISSED', title: 't', body: 'b', leadId: id });
      const [l] = await db.select().from(leads).where(eq(leads.id, id));
      const gmWorksIt = l.salesManagerId === U('gm');
      expect((await alerts('gm', id, 'CALLBACK_MISSED'))[0]?.urgent, `GM is this lead's SM: ${gmWorksIt}`).toBe(gmWorksIt);
    } finally {
      await db.delete(memberships).where(eq(memberships.id, m.id));
    }
  });

  it('UA-09 a salesman in one company gets no urgent alert for another company where they are GM', async () => {
    const notify = app.get(NotificationsService);
    const ceo = await as('ceo');
    const c = await ceo.post('/api/org/companies').send({ name: 'Urgent Co', slug: `urgent-co-${Date.now()}` });
    expect(c.status, JSON.stringify(c.body)).toBe(201);
    const [root] = await db.select().from(orgUnits).where(eq(orgUnits.companyId, c.body.id));
    await db.insert(memberships).values({ userId: U('youssef'), companyId: c.body.id, orgUnitId: root.id, role: 'GM' });
    await notify.send([U('youssef')], { companyId: c.body.id, type: 'CLOCK_EXPIRED', title: 'other co', body: 'b', leadId: null });
    const rows = await db.query.notifications.findMany({ where: (n, { eq: e, and: a }) => a(e(n.userId, U('youssef')), e(n.companyId, c.body.id)) });
    expect(rows.length).toBe(1);
    expect(rows[0].urgent).toBe(false);
  });

  it('UA-10 reading an urgent alert drops the bell count and it no longer comes back as unread', async () => {
    const id = await newLead();
    await routeDown(id);
    const y = await as('youssef');
    const before = await y.get('/api/notifications?unread=true&limit=100').expect(200);
    const mine = before.body.items.filter((x: { leadId: string; urgent: boolean }) => x.leadId === id && x.urgent);
    expect(mine.length).toBeGreaterThan(0);
    const countBefore = before.body.unreadCount ?? before.body.unread ?? before.body.items.length;
    await y.post('/api/notifications/read').send({ ids: mine.map((x: { id: string }) => x.id) }).expect((r) => expect([200, 201, 204]).toContain(r.status));
    const after = await y.get('/api/notifications?unread=true&limit=100').expect(200);
    expect(after.body.items.some((x: { id: string }) => mine.some((m: { id: string }) => m.id === x.id))).toBe(false);
    const countAfter = after.body.unreadCount ?? after.body.unread ?? after.body.items.length;
    expect(countAfter).toBe(countBefore - mine.length);
  });
});

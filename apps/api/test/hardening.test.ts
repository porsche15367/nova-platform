import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { and, eq, sql } from 'drizzle-orm';
import { resetInfra } from './setup';
import { campaign } from './campaigns';
import { createApp } from '../src/main';
import { demoPassword, seedDemo } from '../src/seed';
import { DB } from '../src/common/tokens';
import type { Db } from '../src/database/db';
import { leadActions, leadEvents, leads, memberships, notifications, orgUnits, users } from '../src/database/schema';
import { hashPassword } from '../src/auth/password';
import { EscalationService } from '../src/leads/escalation.service';
import { SettingsService } from '../src/settings/settings.service';
import { DEFAULT_RULES } from '@nova/shared';

let app: INestApplication;
let db: Db;
let seed: Awaited<ReturnType<typeof seedDemo>> & { skipped: false };
const agents: Record<string, ReturnType<typeof request.agent>> = {};
const U = (who: string) => seed.users[`${who}@nova.test`] ?? extra[who];
const extra: Record<string, string> = {};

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

async function rootOf(companyId: string) {
  const [root] = await db.select().from(orgUnits).where(and(eq(orgUnits.companyId, companyId), sql`${orgUnits.parentId} is null`));
  return root;
}

/** A people admin in the brokerage company, which the demo data doesn't have. */
async function addPerson(who: string, role: 'ADMIN' | 'GM', companyId = seed.companyId) {
  const [u] = await db
    .insert(users)
    .values({ name: who, email: `${who}@nova.test`, passwordHash: await hashPassword(seed.password) })
    .returning();
  await db.insert(memberships).values({ userId: u.id, companyId, orgUnitId: (await rootOf(companyId)).id, role });
  extra[who] = u.id;
  return u.id;
}

async function newLead(phone: string) {
  const r = await (await as('ops')).post('/api/leads').send({ phone, clientName: 'Sweep Test', campaignId: await campaign('FACEBOOK'), propertyType: 'APARTMENT' });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body.id as string;
}

beforeAll(async () => {
  await resetInfra();
  app = await createApp();
  await app.init();
  db = app.get(DB);
  seed = (await seedDemo(db, 'hardening-pass-1')) as typeof seed;
  await addPerson('admin1', 'ADMIN');
  await addPerson('gm2', 'GM');
});

afterAll(async () => {
  await app?.close();
});

describe('P0-1 people admin only reaches people below them', () => {
  it('an admin can’t make themselves or anyone else GM, or give the admin role', async () => {
    const admin = await as('admin1');
    const sales = seed.units.sales;
    const root = (await rootOf(seed.companyId)).id;
    await admin.post('/api/org/memberships').send({ userId: U('admin1'), companyId: seed.companyId, orgUnitId: root, role: 'GM' }).expect(403);
    await admin.post('/api/org/memberships').send({ userId: U('ops'), companyId: seed.companyId, orgUnitId: root, role: 'GM' }).expect(403);
    await admin.post('/api/org/memberships').send({ userId: U('ops'), companyId: seed.companyId, orgUnitId: root, role: 'ADMIN' }).expect(403);
    // Below the admin is fine.
    await admin.post('/api/org/memberships').send({ userId: U('ops'), companyId: seed.companyId, orgUnitId: sales, role: 'DIRECTOR' }).expect(201);
  });

  it('an admin can’t reset the GM’s password, change their email or turn off their login', async () => {
    const admin = await as('admin1');
    await admin.post(`/api/org/users/${U('gm')}/password`).send({ password: 'taken-over-123' }).expect(403);
    await admin.patch(`/api/org/users/${U('gm')}`).send({ email: 'attacker@nova.test' }).expect(403);
    await admin.post(`/api/org/users/${U('gm')}/active`).send({ active: false }).expect(403);
    // A salesman is below the admin.
    await admin.patch(`/api/org/users/${U('youssef')}`).send({ phone: '01000000001' }).expect(200);
    // Your own password goes through the profile page, which asks for the current one.
    await admin.post(`/api/org/users/${U('admin1')}/password`).send({ password: 'no-current-needed' }).expect(400);
  });

  it('a GM can’t take over another GM or the admin’s peer, but manages everyone below', async () => {
    const gm = await as('gm');
    await gm.post(`/api/org/users/${U('gm2')}/password`).send({ password: 'taken-over-123' }).expect(403);
    await gm.post(`/api/org/users/${U('admin1')}/password`).send({ password: seed.password }).expect(201);
    delete agents['admin1@nova.test']; // a reset signs them out
  });

  it('no one removes a role at or above their own, or their own role', async () => {
    const admin = await as('admin1');
    const [gmRole] = await db.select().from(memberships).where(and(eq(memberships.userId, U('gm')), eq(memberships.companyId, seed.companyId)));
    await admin.delete(`/api/org/memberships/${gmRole.id}`).expect(403);
    const gm = await as('gm');
    await gm.delete(`/api/org/memberships/${gmRole.id}`).expect(403);
    const [still] = await db.select().from(memberships).where(eq(memberships.id, gmRole.id));
    expect(still.isActive).toBe(true);
  });
});

describe('P0-2 a login shared with another company is the CEO’s to change', () => {
  it('the GM can’t reset someone who also works in another company, but the CEO can', async () => {
    const [other] = await db.select().from(orgUnits).where(eq(orgUnits.id, seed.units.otherCompanySales));
    const [m] = await db
      .insert(memberships)
      .values({ userId: U('karim'), companyId: other.companyId, orgUnitId: other.id, role: 'DIRECTOR' })
      .returning();
    await (await as('gm')).post(`/api/org/users/${U('karim')}/password`).send({ password: 'cross-company-1' }).expect(403);
    await (await as('ceo')).post(`/api/org/users/${U('karim')}/password`).send({ password: seed.password }).expect(201);
    // Once that other placement ends, the GM manages them again.
    await db.update(memberships).set({ isActive: false }).where(eq(memberships.id, m.id));
    await (await as('gm')).patch(`/api/org/users/${U('karim')}`).send({ phone: '01000000002' }).expect(200);
  });

  it('a placement that has ended no longer lets a company manage that login', async () => {
    const [m] = await db.select().from(memberships).where(and(eq(memberships.userId, U('sherif')), eq(memberships.companyId, seed.companyId)));
    await db.update(memberships).set({ isActive: false }).where(eq(memberships.userId, U('sherif')));
    try {
      await (await as('gm')).post(`/api/org/users/${U('sherif')}/password`).send({ password: 'gone-already-1' }).expect(404);
    } finally {
      await db.update(memberships).set({ isActive: true }).where(eq(memberships.id, m.id));
    }
  });
});

describe('P0-3 no repo password outside development', () => {
  it('refuses demo data in a production build unless allowed, and never with the repo default', () => {
    expect(demoPassword({ NODE_ENV: 'test' })).toBe('nova-demo-2026');
    expect(() => demoPassword({ NODE_ENV: 'production' })).toThrow(/Refusing/);
    expect(() => demoPassword({ NODE_ENV: 'production', ALLOW_DEMO_SEED: 'true' })).toThrow(/SEED_PASSWORD/);
    expect(() => demoPassword({ NODE_ENV: 'production', ALLOW_DEMO_SEED: 'true', SEED_PASSWORD: 'nova-demo-2026' })).toThrow(/SEED_PASSWORD/);
    expect(demoPassword({ NODE_ENV: 'production', ALLOW_DEMO_SEED: 'true', SEED_PASSWORD: 'a-strong-staging-pw' })).toBe('a-strong-staging-pw');
  });
});

describe('P0-4 the sweeper catches lost jobs', () => {
  it('expires a clock whose job never ran, once', async () => {
    const id = await newLead('01055550001');
    await db.update(leads).set({ clockDeadline: new Date(Date.now() - 5 * 60_000) }).where(eq(leads.id, id));
    const esc = app.get(EscalationService);
    const first = await esc.sweep();
    expect(first.expired).toBeGreaterThanOrEqual(1);
    const [l] = await db.select().from(leads).where(eq(leads.id, id));
    expect(l.clockExpiredAt).not.toBeNull();
    await esc.sweep();
    const events = await db.select().from(leadEvents).where(and(eq(leadEvents.leadId, id), eq(leadEvents.type, 'CLOCK_EXPIRED')));
    expect(events).toHaveLength(1);
  });

  it('sends a lost callback reminder and the missed alert once each', async () => {
    const id = await newLead('01055550002');
    await (await as('ops')).post(`/api/leads/${id}/assign`).send({ toUserId: U('omar') }).expect(201);
    await (await as('omar')).post(`/api/leads/${id}/assign`).send({ toUserId: U('mahmoud') }).expect(201);
    await (await as('mahmoud')).post(`/api/leads/${id}/assign`).send({ toUserId: U('youssef') }).expect(201);
    const at = new Date(Date.now() + 60 * 60_000).toISOString();
    await (await as('youssef')).post(`/api/leads/${id}/actions`).send({ action: 'CALL_BACK', callbackAt: at }).expect(201);
    // The callback was an hour ago and its job was lost.
    const past = new Date(Date.now() - 60 * 60_000);
    await db.update(leads).set({ callbackAt: past, callbackRemindAt: past }).where(eq(leads.id, id));
    await db.update(leadActions).set({ callbackAt: past }).where(eq(leadActions.leadId, id));
    const esc = app.get(EscalationService);
    await esc.sweep();
    await esc.sweep();
    const sent = async (type: string) =>
      (await db.select().from(notifications).where(and(eq(notifications.leadId, id), eq(notifications.userId, U('youssef')), eq(notifications.type, type)))).length;
    expect(await sent('CALLBACK_DUE')).toBe(1);
    // The missed alert is due a clock's length after the reminder; pretend that passed too.
    await db.update(leads).set({ callbackMissAt: past }).where(eq(leads.id, id));
    await esc.sweep();
    await esc.sweep();
    expect(await sent('CALLBACK_MISSED')).toBe(1);
    // Done with: the lead is out of the sweeper's sets even though it is still in Call back.
    const [l] = await db.select().from(leads).where(eq(leads.id, id));
    expect(l.status).toBe('CALL_BACK');
    expect(l.callbackRemindAt).toBeNull();
    expect(l.callbackMissAt).toBeNull();
  });

  it('runs a lost auto-switch, and leaves expired leads with nothing planned alone', async () => {
    const settings = app.get(SettingsService);
    await settings.updateRules(seed.companyId, U('gm'), {
      ...DEFAULT_RULES,
      autoSwitch: { ...DEFAULT_RULES.autoSwitch, sameTeam: { enabled: true, afterMinutes: 5 } },
    });
    const id = await newLead('01055550003');
    await (await as('ops')).post(`/api/leads/${id}/assign`).send({ toUserId: U('omar') }).expect(201);
    await (await as('omar')).post(`/api/leads/${id}/assign`).send({ toUserId: U('mahmoud') }).expect(201);
    await (await as('mahmoud')).post(`/api/leads/${id}/assign`).send({ toUserId: U('youssef') }).expect(201);
    await db.update(leads).set({ clockDeadline: new Date(Date.now() - 10 * 60_000) }).where(eq(leads.id, id));
    const esc = app.get(EscalationService);
    await esc.sweep();
    const [expired] = await db.select().from(leads).where(eq(leads.id, id));
    expect(expired.autoSwitchDueAt).not.toBeNull(); // planned 5 minutes after expiry
    // Its job was lost and the 5 minutes have passed.
    await db.update(leads).set({ autoSwitchDueAt: new Date(Date.now() - 2 * 60_000) }).where(eq(leads.id, id));
    expect((await esc.sweep()).switched).toBeGreaterThanOrEqual(1);
    const [moved] = await db.select().from(leads).where(eq(leads.id, id));
    expect(moved.holderUserId).not.toBe(U('youssef'));
    expect(moved.autoSwitchDueAt).toBeNull();

    // With auto-switch off, an expired lead plans nothing, so it never sits in the sweeper's set.
    await settings.updateRules(seed.companyId, U('gm'), DEFAULT_RULES);
    const quiet = await newLead('01055550004');
    await db.update(leads).set({ clockDeadline: new Date(Date.now() - 10 * 60_000) }).where(eq(leads.id, quiet));
    await esc.sweep();
    const [q] = await db.select().from(leads).where(eq(leads.id, quiet));
    expect(q.clockExpiredAt).not.toBeNull();
    expect(q.autoSwitchDueAt).toBeNull();
  });
});

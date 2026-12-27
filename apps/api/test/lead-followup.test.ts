import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { and, desc, eq } from 'drizzle-orm';
import { resetInfra } from './setup';
import { campaign } from './campaigns';
import { createApp } from '../src/main';
import { seedDemo } from '../src/seed';
import { DB } from '../src/common/tokens';
import type { Db } from '../src/database/db';
import { leadActions, leadEvents, leads, notifications, users } from '../src/database/schema';
import { EscalationService } from '../src/leads/escalation.service';

let app: INestApplication;
let db: Db;
let seed: Awaited<ReturnType<typeof seedDemo>> & { skipped: false };
const agents: Record<string, ReturnType<typeof request.agent>> = {};
const U = (name: string) => seed.users[`${name}@nova.test`];
let seq = 0;

async function as(name: string) {
  if (!agents[name]) {
    const ag = request.agent(app.getHttpServer());
    await ag.post('/api/auth/login').send({ email: `${name}@nova.test`, password: seed.password }).expect(200);
    agents[name] = ag;
  }
  return agents[name];
}
const phone = () => `0106${String(4_000_000 + ++seq * 37).slice(-7)}`;
async function newLead(extra: Record<string, unknown> = {}) {
  const r = await (await as('ops')).post('/api/leads').send({ phone: phone(), clientName: `Client ${seq}`, campaignId: await campaign('FACEBOOK'), propertyType: 'APARTMENT', ...extra });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body.id as string;
}
const row = async (id: string) => (await db.select().from(leads).where(eq(leads.id, id)))[0];
/** Ops, Omar, Mahmoud, then a salesman of Team 3. */
async function withSalesman(man = 'youssef', extra: Record<string, unknown> = {}) {
  const id = await newLead(extra);
  await (await as('ops')).post(`/api/leads/${id}/assign`).send({ toUserId: U('omar') }).expect(201);
  await (await as('omar')).post(`/api/leads/${id}/assign`).send({ toUserId: U('mahmoud') }).expect(201);
  if (man !== 'mahmoud') await (await as('mahmoud')).post(`/api/leads/${id}/assign`).send({ toUserId: U(man) }).expect(201);
  return id;
}
const act = async (who: string, id: string, body: Record<string, unknown>) => (await as(who)).post(`/api/leads/${id}/actions`).send(body);
const inHours = (h: number) => new Date(Date.now() + h * 3600_000).toISOString();

beforeAll(async () => {
  await resetInfra();
  app = await createApp();
  await app.init();
  db = app.get(DB);
  seed = (await seedDemo(db, 'test-password-123')) as typeof seed;
});
afterAll(async () => {
  await app?.close();
});

const alerts = (leadId: string, type: string) => db.select().from(notifications).where(and(eq(notifications.leadId, leadId), eq(notifications.type, type)));
const lastAction = async (id: string) => (await db.select().from(leadActions).where(eq(leadActions.leadId, id)).orderBy(desc(leadActions.createdAt)).limit(1))[0];
const setMeeting = (id: string, at: string) => db.update(leads).set({ meetingAt: new Date(at) }).where(eq(leads.id, id));

describe('meetings', () => {
  it('need a time ahead and a place', async () => {
    const id = await withSalesman();
    expect((await act('youssef', id, { action: 'MEETING' })).body.code).toBe('MEETING_TIME');
    expect((await act('youssef', id, { action: 'MEETING', meetingAt: inHours(2) })).status).toBe(400);
    expect((await act('youssef', id, { action: 'MEETING', meetingAt: inHours(-2), meetingPlace: 'SITE' })).status).toBe(400);
    expect((await act('youssef', id, { action: 'MEETING', meetingAt: inHours(5), meetingPlace: 'SITE' })).status).toBe(201);
    const l = await row(id);
    expect(l).toMatchObject({ status: 'MEETING', meetingPlace: 'SITE', callbackAt: null });
    // Reminded an hour before.
    expect(l.meetingAt!.getTime() - l.callbackRemindAt!.getTime()).toBe(3600_000);
    expect((await (await as('youssef')).get(`/api/leads/${id}`)).body).toMatchObject({ meetingPlace: 'SITE', meetingAt: l.meetingAt!.toISOString() });
  });

  it('booked for sooner than an hour, the reminder comes at its time', async () => {
    const id = await withSalesman();
    await act('youssef', id, { action: 'MEETING', meetingAt: inHours(0.5), meetingPlace: 'OFFICE' });
    const l = await row(id);
    expect(l.callbackRemindAt).toEqual(l.meetingAt);
  });

  it('reminds once, then tells the managers once when nothing is recorded', async () => {
    const esc = app.get(EscalationService);
    const id = await withSalesman();
    await act('youssef', id, { action: 'MEETING', meetingAt: inHours(5), meetingPlace: 'ONLINE' });
    const a = await lastAction(id);
    expect(await esc.callbackDue(id, a.id)).toBe('sent');
    expect(await esc.callbackDue(id, a.id)).toBe('stale');
    expect((await alerts(id, 'MEETING_DUE')).map((n) => n.userId)).toEqual([U('youssef')]);
    const l = await row(id);
    expect(l.callbackMissAt!.getTime() - l.meetingAt!.getTime()).toBe(2 * 3600_000);

    // The sweeper finds it even if the job was lost.
    await db.update(leads).set({ callbackMissAt: new Date(Date.now() - 5 * 60_000) }).where(eq(leads.id, id));
    await esc.sweep();
    await esc.sweep();
    expect((await alerts(id, 'MEETING_MISSED')).map((n) => n.userId).sort()).toEqual([U('youssef'), U('mahmoud'), U('omar'), U('gm')].sort());
  });

  it('a reminder for a meeting that has moved on does nothing', async () => {
    const esc = app.get(EscalationService);
    const id = await withSalesman();
    await act('youssef', id, { action: 'MEETING', meetingAt: inHours(5), meetingPlace: 'OFFICE' });
    const a = await lastAction(id);
    await act('youssef', id, { action: 'INTERESTED' });
    expect(await esc.callbackDue(id, a.id)).toBe('stale');
    expect(await row(id)).toMatchObject({ meetingAt: null, meetingPlace: null, callbackRemindAt: null });
  });

  it('after its time, the next outcome says whether it took place', async () => {
    const id = await withSalesman();
    await act('youssef', id, { action: 'MEETING', meetingAt: inHours(5), meetingPlace: 'SITE' });
    await setMeeting(id, inHours(-1));
    expect((await act('youssef', id, { action: 'INTERESTED' })).body.code).toBe('MEETING_RESULT');
    expect((await act('youssef', id, { action: 'CALL_BACK', callbackAt: inHours(2), meetingResult: 'NO_SHOW' })).status).toBe(201);
    expect((await lastAction(id)).meetingResult).toBe('NO_SHOW');
    const [e] = await db.select().from(leadEvents).where(eq(leadEvents.leadId, id)).orderBy(desc(leadEvents.id)).limit(1);
    expect(e.data).toMatchObject({ action: 'CALL_BACK', meetingResult: 'NO_SHOW' });
  });

  it('a team leader sees the team’s meetings today, a salesman only their own', async () => {
    const mine = await withSalesman('mona');
    const late = await withSalesman('mona');
    const far = await withSalesman('mona');
    for (const id of [mine, late, far]) await act('mona', id, { action: 'MEETING', meetingAt: inHours(72), meetingPlace: 'SITE' });
    const minute = new Date(Date.now() + 60_000).toISOString();
    await setMeeting(mine, minute);
    await setMeeting(late, inHours(-3));
    const ids = async (who: string, when: string) =>
      (await (await as(who)).get(`/api/leads?view=meetings&when=${when}`).expect(200)).body.items.map((l: { id: string }) => l.id) as string[];
    expect(await ids('mahmoud', 'LATE')).toContain(late);
    expect(await ids('mahmoud', 'UPCOMING')).toContain(far);
    // A minute from now is today, unless this runs in the last minute before midnight in Cairo.
    expect([...(await ids('mahmoud', 'TODAY')), ...(await ids('mahmoud', 'UPCOMING'))]).toContain(mine);
    expect(await ids('hady', 'LATE')).not.toContain(late);
    expect(await ids('youssef', 'LATE')).not.toContain(late);
    expect((await (await as('mona')).get('/api/leads/meeting-counts').expect(200)).body).toMatchObject({ LATE: 1 });
    expect((await (await as('mona')).get('/api/leads/counts').expect(200)).body.needsAction).toBe(1);
  });
});

describe('reasons for lost leads', () => {
  it('Not interested needs a reason, and Other needs a note', async () => {
    const id = await withSalesman();
    expect((await act('youssef', id, { action: 'NOT_INTERESTED' })).body.code).toBe('LOST_REASON');
    expect((await act('youssef', id, { action: 'NOT_INTERESTED', lostReason: 'OTHER' })).status).toBe(400);
    expect((await act('youssef', id, { action: 'NOT_INTERESTED', lostReason: 'PRICE' })).status).toBe(201);
    expect((await (await as('mahmoud')).get(`/api/leads/${id}`)).body.lostReason).toBe('PRICE');
    // A new salesman starts clean.
    await (await as('mahmoud')).post(`/api/leads/${id}/recycle`).send({ toUserId: U('mona') }).expect(201);
    expect(await row(id)).toMatchObject({ status: 'NEW', lostReason: null });
  });

  it('counts Not reachable in a row and offers the lead to its managers once, at the third', async () => {
    const id = await withSalesman();
    await act('youssef', id, { action: 'NOT_REACHABLE' });
    await act('youssef', id, { action: 'INTERESTED' });
    for (let n = 1; n <= 4; n++) {
      await act('youssef', id, { action: 'NOT_REACHABLE' });
      expect((await row(id)).notReachableCount).toBe(n);
      expect(await alerts(id, 'NOT_REACHABLE_LIMIT')).toHaveLength(n >= 3 ? 2 : 0);
    }
    expect((await alerts(id, 'NOT_REACHABLE_LIMIT')).map((n) => n.userId).sort()).toEqual([U('mahmoud'), U('omar')].sort());
  });
});

describe('turning off someone with open leads', () => {
  it('asks who takes them, then moves them in the same step', async () => {
    const gm = await as('gm');
    const [fresh, busy, away, closed] = [await withSalesman('rania'), await withSalesman('rania'), await withSalesman('rania'), await withSalesman('rania')];
    await act('rania', busy, { action: 'CALL_BACK', callbackAt: inHours(4) });
    await act('rania', away, { action: 'NOT_REACHABLE' });
    await act('rania', closed, { action: 'NOT_INTERESTED', lostReason: 'PRICE' });

    expect((await gm.get(`/api/org/users/${U('rania')}/handover`).expect(200)).body).toEqual({ openLeads: 3, manager: { id: U('mahmoud'), name: 'Mahmoud Nabil' }, teammates: 3 });
    await (await as('mahmoud')).get(`/api/org/users/${U('rania')}/handover`).expect(403);
    const refused = await gm.post(`/api/org/users/${U('rania')}/active`).send({ active: false }).expect(409);
    expect(refused.body).toMatchObject({ code: 'OPEN_LEADS', plan: { openLeads: 3 } });
    // Refused means nothing changed: the login still works.
    expect((await db.select().from(users).where(eq(users.id, U('rania'))))[0].isActive).toBe(true);
    await (await as('rania')).get('/api/auth/me').expect(200);

    await gm.post(`/api/org/users/${U('rania')}/active`).send({ active: false, handover: 'MANAGER' }).expect(201);
    await (await as('rania')).get('/api/auth/me').expect(401);
    // Not called yet: timed for the new holder. Under way: keeps its callback, with no clock. Not reachable: new again.
    expect(await row(fresh)).toMatchObject({ holderUserId: U('mahmoud'), stage: 'TEAM_LEADER', status: 'NEW' });
    expect((await row(fresh)).clockDeadline).not.toBeNull();
    const b = await row(busy);
    expect(b).toMatchObject({ holderUserId: U('mahmoud'), status: 'CALL_BACK', clockDeadline: null });
    expect(b.callbackRemindAt).not.toBeNull();
    expect(await row(away)).toMatchObject({ holderUserId: U('mahmoud'), status: 'NEW', notReachableCount: 0 });
    expect(await row(closed)).toMatchObject({ holderUserId: U('rania'), status: 'NOT_INTERESTED' });
    const [moved] = await db.select().from(leadEvents).where(and(eq(leadEvents.leadId, busy), eq(leadEvents.type, 'MOVED')));
    expect(moved.actorUserId).toBe(U('gm'));
    const told = await db.select().from(notifications).where(and(eq(notifications.userId, U('mahmoud')), eq(notifications.type, 'LEADS_HANDED_MANY')));
    expect(told).toHaveLength(1);
    expect(told[0].data).toMatchObject({ n: 3, holder: 'Rania Fouad' });
  });

  it('spreads them across the rest of the team, fewest open leads first', async () => {
    const ids = [];
    for (let i = 0; i < 6; i++) ids.push(await withSalesman('ahmed.samir'));
    await (await as('gm')).post(`/api/org/users/${U('ahmed.samir')}/active`).send({ active: false, handover: 'TEAM' }).expect(201);
    const holders = (await Promise.all(ids.map(row))).map((l) => l.holderUserId);
    // Rania is already off, so only Youssef and Mona are left to share them.
    expect(new Set(holders)).toEqual(new Set([U('youssef'), U('mona')]));
  });

  it('with no team left, the leads go up the line; with nobody at all, they go back to Operations and the GM and CEO are told', async () => {
    const gm = await as('gm');
    const id = await newLead();
    await (await as('ops')).post(`/api/leads/${id}/assign`).send({ toUserId: U('nadia') }).expect(201);
    await (await as('nadia')).post(`/api/leads/${id}/assign`).send({ toUserId: U('tarek') }).expect(201);
    // Hana and Sherif hold nothing, so turning them off asks nothing.
    for (const who of ['hana', 'sherif']) await gm.post(`/api/org/users/${U(who)}/active`).send({ active: false }).expect(201);
    expect((await gm.get(`/api/org/users/${U('tarek')}/handover`).expect(200)).body).toMatchObject({ openLeads: 1, manager: { id: U('nadia') }, teammates: 0 });
    await gm.post(`/api/org/users/${U('tarek')}/active`).send({ active: false, handover: 'TEAM' }).expect(201);
    expect(await row(id)).toMatchObject({ holderUserId: U('nadia'), stage: 'SALES_MANAGER' });
    await gm.post(`/api/org/users/${U('nadia')}/active`).send({ active: false }).expect(201);
    expect(await row(id)).toMatchObject({ holderUserId: null, stage: 'OPERATIONS', status: 'NEW', teamId: null, salesManagerId: null });
    expect((await row(id)).clockDeadline).not.toBeNull();
    const told = await db.select().from(notifications).where(eq(notifications.type, 'LEADS_LEFT'));
    expect(new Set(told.map((n) => n.userId))).toEqual(new Set([U('gm'), U('ceo'), U('ops')]));
    expect(told[0].data).toMatchObject({ n: 1 });
    // Operations hands it out again like any new lead.
    await (await as('ops')).post(`/api/leads/${id}/assign`).send({ toUserId: U('omar') }).expect(201);
    expect(await row(id)).toMatchObject({ holderUserId: U('omar'), stage: 'SALES_MANAGER' });
  });

  it('ending a place or changing role asks too; changing team does not', async () => {
    const gm = await as('gm');
    const id = await withSalesman('mona');
    const people = (await gm.get(`/api/org/people?userId=${U('mona')}`).expect(200)).body.items;
    const place = people[0].roles[0].membershipId;
    await gm.delete(`/api/org/memberships/${place}`).expect(409);
    await gm.patch(`/api/org/memberships/${place}`).send({ orgUnitId: seed.units.sales, role: 'OPERATIONS' }).expect(409);
    const moved = await gm.patch(`/api/org/memberships/${place}`).send({ orgUnitId: seed.units.team1, role: 'SALESMAN' }).expect(200);
    expect((await row(id)).holderUserId).toBe(U('mona'));
    await gm.patch(`/api/org/memberships/${moved.body.id}`).send({ orgUnitId: seed.units.team3, role: 'SALESMAN' }).expect(200);
    await gm.delete(`/api/org/memberships/${place}?handover=MANAGER`).expect(200);
    expect((await row(id)).holderUserId).toBe(U('mahmoud'));
  });
});

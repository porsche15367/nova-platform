/** Reservations that end, deals far from the list price, units that match a lead, who referred a client, and the agenda. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { INestApplication } from '@nestjs/common';
import type { Agenda, DealPage, LeadDetail, UnitMatches } from '@nova/shared';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { resetInfra } from './setup';
import { campaign } from './campaigns';
import { createApp } from '../src/main';
import { seedDemo } from '../src/seed';
import { DB } from '../src/common/tokens';
import type { Db } from '../src/database/db';
import { addDays } from '../src/common/time';
import { ReservationsService } from '../src/deals/reservations.service';

let app: INestApplication;
let db: Db;
let seed: Awaited<ReturnType<typeof seedDemo>> & { skipped: false };
const agents: Record<string, ReturnType<typeof request.agent>> = {};
const U = (who: string) => seed.users[`${who}@nova.test`];
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date());
const plus = (n: number) => addDays(today, n);
/** 11:00 in Cairo or later, on that day. */
const morning = (day: string) => new Date(`${day}T09:30:00Z`);

async function as(who: string) {
  if (!agents[who]) {
    const ag = request.agent(app.getHttpServer());
    await ag.post('/api/auth/login').send({ email: `${who}@nova.test`, password: seed.password }).expect(200);
    agents[who] = ag;
  }
  return agents[who];
}

let seq = 0;
async function addLead(extra: Record<string, unknown> = {}) {
  seq += 1;
  const r = await (await as('ops'))
    .post('/api/leads')
    .send({ phone: `0108${String(1000000 + seq)}`, clientName: `Gap Client ${seq}`, campaignId: await campaign('FACEBOOK'), propertyType: 'APARTMENT', ...extra });
  return { status: r.status, body: r.body, id: r.body.id as string, phone: `0108${String(1000000 + seq)}`, name: `Gap Client ${seq}` };
}
async function newLead(extra: Record<string, unknown> = {}, salesman = 'youssef') {
  const { id } = await addLead(extra);
  for (const [by, to] of [['ops', 'omar'], ['omar', 'mahmoud'], ['mahmoud', salesman]]) {
    await (await as(by)).post(`/api/leads/${id}/assign`).send({ toUserId: U(to) }).expect(201);
  }
  return id;
}
async function record(lead: string, action: string, deal: Record<string, unknown>, who = 'youssef') {
  const ids: string[] = [];
  for (let i = 0; i < 5; i++) {
    const r = await (await as(who)).post('/api/attachments').attach('file', Buffer.from(`%PDF-1.4 page ${i}`), { filename: `p${i}.pdf`, contentType: 'application/pdf' });
    ids.push(r.body.id);
  }
  return (await as(who)).post(`/api/leads/${lead}/actions`).send({ action, deal, contractAttachmentIds: ids });
}
async function reserve(lead: string, propertyId: string, value = 5_000_000) {
  const r = await record(lead, 'RESERVATION', { propertyId, value });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body.dealId as string;
}
const act = async (lead: string, b: Record<string, unknown>, who = 'youssef') => (await as(who)).post(`/api/leads/${lead}/actions`).send(b).expect(201);

let proj = '';
let other = '';
async function unit(code: string, more: Record<string, unknown> = {}) {
  return (await (await as('ops')).post('/api/inventory/properties').send({ projectId: proj, code, propertyType: 'APARTMENT', price: 5_000_000, ...more }).expect(201)).body.id as string;
}
const detail = async (who: string, id: string) => (await (await as(who)).get(`/api/leads/${id}`).expect(200)).body as LeadDetail;
const deals = async (who: string, q = '') => ((await (await as(who)).get(`/api/deals?limit=100${q}`).expect(200)).body as DealPage).items;
const extend = async (who: string, id: string, until: string, reason = 'Waiting for the bank') => (await as(who)).post(`/api/deals/${id}/extend`).send({ until, reason });
const sweep = (day: string) => app.get(ReservationsService).sweep(morning(day));
async function alerts(type: string, dealId: string) {
  const r = await db.execute(sql`select u.email from notifications n join users u on u.id = n.user_id where n.type = ${type} and n.data->>'dealId' = ${dealId} order by u.email`);
  return r.rows.map((x) => String(x['email']).split('@')[0]);
}
/** Sweeps skip what was reserved the same day, as a real one would. */
const backdate = (id: string) => db.execute(sql`update deals set created_at = created_at - interval '1 day' where id = ${id}`);

beforeAll(async () => {
  await resetInfra();
  app = await createApp();
  await app.init();
  db = app.get(DB);
  seed = (await seedDemo(db, 'gaps-password-123')) as typeof seed;
  const ops = await as('ops');
  const dev = (await ops.post('/api/inventory/developers').send({ name: 'Gap Dev' }).expect(201)).body.id;
  proj = (await ops.post('/api/inventory/projects').send({ developerId: dev, name: 'Gap Project' }).expect(201)).body.id;
  other = (await ops.post('/api/inventory/projects').send({ developerId: dev, name: 'Gap Second' }).expect(201)).body.id;
});
afterAll(async () => {
  await app?.close();
});

describe('a reservation with a last day', () => {
  it('holds for the days in Rules, and the lead, the deals and the unit all show it', async () => {
    const u = await unit('R-1');
    const lead = await newLead();
    const id = await reserve(lead, u);
    const line = (await deals('youssef', '&mine=true')).find((d) => d.id === id)!;
    expect(line).toMatchObject({ expiresOn: plus(14), canExtend: false, listPrice: 5_000_000 });
    expect((await detail('youssef', lead)).reservations).toEqual([{ dealId: id, unit: 'R-1', project: 'Gap Project', expiresOn: plus(14), canExtend: false }]);
    expect((await detail('mahmoud', lead)).reservations[0]).toMatchObject({ canExtend: true });
    expect((await (await as('ops')).get(`/api/inventory/properties/${u}/holder`)).body.holder.expiresOn).toBe(plus(14));

    const gm = await as('gm');
    const rules = (await gm.get('/api/settings/rules').expect(200)).body;
    await gm.put('/api/settings/rules').send({ ...rules, reservationDays: 7 }).expect(200);
    // An app from before this rule sends the others without it: the saved number stays.
    const { reservationDays: _, ...old } = rules;
    await gm.put('/api/settings/rules').send(old).expect(200);
    const id2 = await reserve(await newLead(), await unit('R-2'));
    expect((await deals('finance')).find((d) => d.id === id2)!.expiresOn).toBe(plus(7));
    await gm.put('/api/settings/rules').send({ ...rules, reservationDays: 14 }).expect(200);
  });

  it('a done deal has no last day', async () => {
    const r = await record(await newLead(), 'DONE_DEAL', { propertyId: await unit('R-3'), value: 5_000_000 });
    expect((await deals('finance')).find((d) => d.id === r.body.dealId)!.expiresOn).toBeNull();
  });

  it('is extended by the team leader, the managers and Finance, with a reason, and never by the salesman', async () => {
    const lead = await newLead();
    const id = await reserve(lead, await unit('R-4'));
    expect((await extend('youssef', id, plus(20))).status).toBe(403);
    expect((await extend('ops', id, plus(20))).status).toBe(403);
    // A team leader of another team doesn't learn that it exists.
    const teamless = (await db.execute(sql`select u.email from users u join memberships m on m.user_id = u.id where m.role = 'TEAM_LEADER' and u.id <> ${U('mahmoud')} and m.org_unit_id not in (select team_id from deals where id = ${id}) limit 1`)).rows[0];
    if (teamless) expect((await extend(String(teamless['email']).split('@')[0]!, id, plus(20))).status).toBe(404);
    expect((await extend('mahmoud', id, plus(20), '')).status).toBe(400);
    expect((await extend('mahmoud', id, today)).body.code).toBe('EXTEND_PAST');
    expect((await extend('mahmoud', id, plus(181))).body.code).toBe('EXTEND_FAR');
    expect((await extend('mahmoud', id, plus(20))).status).toBe(201);
    expect((await extend('finance', id, plus(25))).status).toBe(201);
    const d = await detail('omar', lead);
    expect(d.reservations[0].expiresOn).toBe(plus(25));
    expect(d.history!.filter((e) => e.type === 'RESERVATION_EXTENDED').map((e) => e.data)).toMatchObject([
      { from: plus(14), to: plus(20), reason: 'Waiting for the bank', unit: 'R-4' },
      { from: plus(20), to: plus(25) },
    ]);
  });

  it('warns two days before and tells once when it is over, without cancelling', async () => {
    const lead = await newLead();
    const u = await unit('R-5');
    const id = await reserve(lead, u);
    await backdate(id);
    await sweep(plus(11));
    expect(await alerts('RESERVATION_ENDING', id)).toEqual([]);
    // Before the morning hour nothing rings.
    await app.get(ReservationsService).sweep(new Date(`${plus(12)}T03:00:00Z`));
    expect(await alerts('RESERVATION_ENDING', id)).toEqual([]);
    await Promise.all([sweep(plus(12)), sweep(plus(12))]);
    await sweep(plus(13));
    await sweep(plus(14));
    expect(await alerts('RESERVATION_ENDING', id)).toEqual(['finance', 'mahmoud', 'youssef']);
    expect(await alerts('RESERVATION_ENDED', id)).toEqual([]);
    await sweep(plus(15));
    await sweep(plus(16));
    expect(await alerts('RESERVATION_ENDED', id)).toEqual(['finance', 'mahmoud', 'omar', 'youssef']);
    expect((await detail('omar', lead)).history!.filter((e) => e.type === 'RESERVATION_ENDED')).toHaveLength(1);
    expect((await (await as('ops')).get(`/api/inventory/properties/${u}/holder`)).body.holder.dealId).toBe(id);
    // More time makes both due again.
    expect((await extend('mahmoud', id, plus(30))).status).toBe(201);
    await sweep(plus(29));
    expect(await alerts('RESERVATION_ENDING', id)).toHaveLength(6);
  });

  it('tells the salesman who has the client now, and says nothing about sold or cancelled ones', async () => {
    const lead = await newLead();
    const id = await reserve(lead, await unit('R-6'));
    await (await as('mahmoud')).post(`/api/leads/${lead}/assign`).send({ toUserId: U('mona'), reason: 'On holiday' }).expect(201);
    expect((await detail('mona', lead)).reservations[0]).toMatchObject({ dealId: id, canExtend: false });

    const u = await unit('R-7');
    const soldLead = await newLead();
    const sold = await reserve(soldLead, u);
    expect((await record(soldLead, 'DONE_DEAL', { propertyId: u, value: 5_000_000 })).status).toBe(201);
    const cancelled = await reserve(await newLead(), await unit('R-8'));
    const fin = await as('finance');
    await fin.put(`/api/deals/${cancelled}/status`).send({ status: 'CANCELLED', reason: 'The client changed their mind' }).expect(200);
    for (const d of [id, sold, cancelled]) await backdate(d);
    await sweep(plus(13));
    expect(await alerts('RESERVATION_ENDING', id)).toContain('mona');
    expect(await alerts('RESERVATION_ENDING', id)).not.toContain('youssef');
    expect(await alerts('RESERVATION_ENDING', sold)).toEqual([]);
    expect(await alerts('RESERVATION_ENDING', cancelled)).toEqual([]);
    expect((await detail('youssef', soldLead)).reservations).toEqual([]);
    expect((await extend('finance', sold, plus(20))).body.code).toBe('NOT_WAITING');

    // Back after its last day: a full new period, not an instant "ended".
    await db.execute(sql`update deals set expires_on = ${plus(-3)}::date where id = ${cancelled}`);
    await fin.put(`/api/deals/${cancelled}/status`).send({ status: 'IN_REVIEW' }).expect(200);
    expect((await deals('finance')).find((d) => d.id === cancelled)!.expiresOn).toBe(plus(14));
  });
});

describe('a deal value far from the list price', () => {
  it('is refused until it is confirmed, and saves nothing before that', async () => {
    const u = await unit('V-1');
    const lead = await newLead();
    const r = await record(lead, 'RESERVATION', { propertyId: u, value: 500_000 });
    expect(r.status).toBe(400);
    expect(r.body).toMatchObject({ code: 'VALUE_FAR', listPrice: 5_000_000, percent: -90 });
    expect((await detail('youssef', lead)).status).toBe('NEW');
    expect((await record(lead, 'RESERVATION', { propertyId: u, value: 50_000_000 })).body).toMatchObject({ code: 'VALUE_FAR', percent: 900 });
    const ok = await record(lead, 'RESERVATION', { propertyId: u, value: 500_000, confirmValue: true });
    expect(ok.status).toBe(201);
    expect((await deals('finance')).find((d) => d.id === ok.body.dealId)).toMatchObject({ value: 500_000, listPrice: 5_000_000 });
  });

  it('passes within 20% and for a typed unit with no list price', async () => {
    expect((await record(await newLead(), 'RESERVATION', { propertyId: await unit('V-2'), value: 4_000_000 })).status).toBe(201);
    expect((await record(await newLead(), 'RESERVATION', { propertyId: await unit('V-3'), value: 6_000_000 })).status).toBe(201);
    expect((await record(await newLead(), 'RESERVATION', { unit: 'Typed 77', value: 10 })).status).toBe(201);
  });
});

describe('units that match a lead', () => {
  const matches = async (who: string, lead: string, limit = 50) => (await as(who)).get(`/api/inventory/matches?lead=${lead}&limit=${limit}`);

  it('offers free units of the right type, near the budget and the rooms, the best first', async () => {
    const villa = { propertyType: 'VILLA', projectId: other };
    await unit('M-exact', { ...villa, price: 21_000_000, rooms: 4 });
    await unit('M-project', { ...villa, projectId: proj, price: 21_900_000, rooms: 3 });
    await unit('M-over', { ...villa, price: 23_000_000, rooms: 4 });
    await unit('M-unknown', { ...villa, price: 21_000_000 });
    await unit('M-dear', { ...villa, price: 30_000_000, rooms: 4 });
    await unit('M-small', { ...villa, price: 21_000_000, rooms: 1 });
    await unit('M-sold', { ...villa, price: 21_000_000, rooms: 4, status: 'SOLD' });
    await unit('M-flat', { price: 21_000_000, rooms: 4, projectId: other });
    const lead = await newLead({ propertyType: 'VILLA', rooms: 4, budgetMin: 20_000_000, budgetMax: 22_000_000, project: ' gap project ' });
    const r = (await matches('youssef', lead)).body as UnitMatches;
    const ours = r.items.filter((x) => x.code.startsWith('M-'));
    expect(ours.map((x) => x.code)).toEqual(['M-project', 'M-exact', 'M-unknown', 'M-over']);
    expect(ours[0]).toMatchObject({ sameProject: true, sameRooms: false, budget: 'IN' });
    expect(ours[2]).toMatchObject({ sameRooms: null });
    expect(ours[3]).toMatchObject({ budget: 'OVER', sameRooms: true, sameProject: false });
    const one = (await matches('mahmoud', lead, 1)).body as UnitMatches;
    expect([one.items.length, one.total]).toEqual([1, r.total]);
    // Somebody else's lead stays unseen.
    expect((await matches('mona', lead)).status).toBe(404);
  });

  it('leaves out a unit another deal still holds, and says when there is nothing to go by', async () => {
    const u = await unit('H-1', { propertyType: 'CLINIC' });
    const lead = await newLead({ propertyType: 'CLINIC' });
    expect(((await matches('youssef', lead)).body as UnitMatches).items.map((x) => x.code)).toContain('H-1');
    await reserve(await newLead(), u);
    await (await as('ops')).patch(`/api/inventory/properties/${u}`).send({ status: 'AVAILABLE', releaseLiveDeal: true, releaseReason: 'Client left' }).expect(200);
    expect(((await matches('youssef', lead)).body as UnitMatches).items.map((x) => x.code)).not.toContain('H-1');
    const blank = await newLead({ propertyType: null });
    expect((await matches('youssef', blank)).body).toEqual({ items: [], total: 0, noDetails: true });
    const named = await newLead({ propertyType: null, project: 'Gap Second' });
    const r = (await matches('youssef', named)).body as UnitMatches;
    expect(r.total).toBeGreaterThan(0);
    expect(r.items.every((x) => x.sameProject)).toBe(true);
  });
});

describe('who referred a client', () => {
  it('is a client, an employee or a name, seen by everyone but salesmen', async () => {
    const from = await addLead();
    const c = await newLead({ referrer: { kind: 'CLIENT', phone: from.phone } });
    expect((await detail('mahmoud', c)).referrer).toMatchObject({ kind: 'CLIENT', name: from.name, phone: from.phone });
    expect(await detail('youssef', c)).not.toHaveProperty('referrer');
    const e = await addLead({ referrer: { kind: 'EMPLOYEE', userId: U('mona') } });
    expect((await detail('gm', e.id)).referrer).toMatchObject({ kind: 'EMPLOYEE', id: U('mona') });
    const o = await addLead({ referrer: { kind: 'OTHER', name: '  Doctor   Samir ' } });
    expect((await detail('gm', o.id)).referrer).toEqual({ kind: 'OTHER', id: null, name: 'Doctor Samir', phone: null });
    expect((await detail('gm', from.id)).referrer).toBeNull();
    expect((await addLead({ referrer: { kind: 'CLIENT', phone: '01999999999' } })).body.code).toBe('REFERRER_NOT_FOUND');
    expect((await addLead({ phone: from.phone, referrer: { kind: 'CLIENT', phone: from.phone } })).body.code).toBe('REFERRER_SELF');
  });

  it('is corrected by Operations and management, and the change is in the history', async () => {
    const lead = await newLead();
    const set = async (who: string, referrer: unknown) => (await as(who)).post(`/api/leads/${lead}/referrer`).send({ referrer });
    expect((await set('youssef', null)).status).toBe(403);
    expect((await set('mahmoud', null)).status).toBe(403);
    expect((await set('ops', { kind: 'OTHER', name: 'Samir' })).status).toBe(201);
    expect((await set('ops', { kind: 'EMPLOYEE', userId: U('mona') })).status).toBe(201);
    expect((await set('gm', null)).status).toBe(201);
    const d = await detail('gm', lead);
    expect(d.referrer).toBeNull();
    const changes = d.history!.filter((x) => x.type === 'REFERRAL_CHANGED').map((x) => [x.data.from, x.data.to]);
    expect(changes).toHaveLength(3);
    expect(changes[0]).toEqual([null, 'Samir']);
    expect(changes[2][1]).toBeNull();
    const names = (await (await as('ops')).get('/api/leads/referrers?q=mon').expect(200)).body;
    expect(names.map((x: { id: string }) => x.id)).toContain(U('mona'));
    await (await as('youssef')).get('/api/leads/referrers').expect(403);
  });

  it('is read from a sheet: a phone, an employee or any name', async () => {
    const from = await addLead();
    const [{ name }] = (await db.execute(sql`select name from users where id = ${U('mona')}`)).rows as Array<{ name: string }>;
    const base = async (n: number, referredBy: string) => ({ phone: `0109${2000000 + n}`, clientName: `Sheet ${n}`, campaignId: await campaign('FACEBOOK'), referredBy });
    const rows = await Promise.all([base(1, from.phone), base(2, name.toUpperCase()), base(3, 'Uncle Fathy'), base(4, '0100 000 0001')]);
    const out = (await (await as('ops')).post('/api/leads/bulk').send({ rows }).expect(201)).body as Array<{ id: string }>;
    const got = [];
    for (const r of out) got.push((await detail('gm', r.id)).referrer);
    expect(got).toMatchObject([{ kind: 'CLIENT', name: from.name }, { kind: 'EMPLOYEE', id: U('mona') }, { kind: 'OTHER', name: 'Uncle Fathy' }, { kind: 'OTHER', name: '0100 000 0001' }]);
  });
});

describe('the agenda', () => {
  const agenda = async (who: string, day = '') => (await (await as(who)).get(`/api/leads/agenda${day && `?day=${day}`}`).expect(200)).body as Agenda;

  it('puts callbacks and meetings of a day together, late ones first', async () => {
    const before = await agenda('youssef');
    const at = (day: string, h: string) => `${day}T${h}:00Z`;
    const [call, meet, late] = [await newLead(), await newLead(), await newLead()];
    await act(call, { action: 'CALL_BACK', callbackAt: at(plus(2), '12:00') });
    await act(meet, { action: 'MEETING', meetingAt: at(plus(2), '09:00'), meetingPlace: 'OFFICE' });
    await act(late, { action: 'CALL_BACK', callbackAt: at(plus(2), '10:00') });
    await db.execute(sql`update leads set callback_at = now() - interval '2 days' where id = ${late}`);
    const d2 = await agenda('youssef', plus(2));
    expect(d2.items.map((l) => l.id).filter((x) => [call, meet, late].includes(x))).toEqual([meet, call]);
    expect(d2.late).toEqual([]);
    const now = await agenda('youssef');
    expect(now.day).toBe(today);
    expect(now.late.map((l) => l.id)).toContain(late);
    expect(now.lateTotal).toBe(before.lateTotal + 1);
    expect(now.days).toHaveLength(7);
    expect(now.days[0]).toEqual({ day: today, n: before.days[0].n + 1 });
    expect(now.days[2].n).toBe(before.days[2].n + 2);
    // A past day is today: what was missed is in Late.
    expect((await agenda('youssef', plus(-4))).day).toBe(today);
    // The team leader sees the team's; a colleague doesn't.
    expect((await agenda('mahmoud', plus(2))).items.map((l) => l.id)).toEqual(expect.arrayContaining([meet, call]));
    expect((await agenda('mona', plus(2))).items.map((l) => l.id)).not.toContain(call);
    // Recording the outcome takes it off.
    await act(late, { action: 'INTERESTED' });
    expect((await agenda('youssef')).late.map((l) => l.id)).not.toContain(late);
  });
});

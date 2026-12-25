/**
 * My leads for the salesman: counts by type and status that always match the list, search across closed leads,
 * Filters, paging, and no leads that aren't theirs.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { eq, sql } from 'drizzle-orm';
import { LEAD_STATUSES, type LeadSummary, type MyLeadCounts } from '@nova/shared';
import { resetInfra } from './setup';
import { campaign } from './campaigns';
import { createApp } from '../src/main';
import { seedDemo } from '../src/seed';
import { DB } from '../src/common/tokens';
import type { Db } from '../src/database/db';
import { leads } from '../src/database/schema';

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

let seq = 0;
async function lead(extra: Record<string, unknown> = {}, to = 'youssef') {
  seq += 1;
  const phone = `0107${String(1000000 + seq * 37).slice(-7)}`;
  const r = await (await as('ops'))
    .post('/api/leads')
    .send({ phone, clientName: `Mine ${seq}`, campaignId: await campaign('FACEBOOK'), propertyType: 'APARTMENT', ...extra });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  const id = r.body.id as string;
  const tl = to === 'karim' ? 'hady' : 'mahmoud';
  for (const [by, who] of [
    ['ops', 'omar'],
    ['omar', tl],
    [tl, to],
  ]) {
    const a = await (await as(by)).post(`/api/leads/${id}/assign`).send({ toUserId: U(who) });
    expect(a.status, JSON.stringify(a.body)).toBe(201);
  }
  return { id, phone };
}

const act = async (id: string, body: Record<string, unknown>) => {
  const r = await (await as('youssef')).post(`/api/leads/${id}/actions`).send(body);
  expect(r.status, JSON.stringify(r.body)).toBe(201);
};
const list = async (q: Record<string, string | undefined> = {}, who = 'youssef') =>
  (await (await as(who)).get('/api/leads').query({ view: 'myLeads', limit: '100', ...q }).expect(200)).body.items as LeadSummary[];
const counts = async (q: Record<string, string | undefined> = {}, who = 'youssef') =>
  (await (await as(who)).get('/api/leads/counts').query(q).expect(200)).body as MyLeadCounts;

beforeAll(async () => {
  await resetInfra();
  app = await createApp();
  await app.init();
  db = app.get(DB);
  seed = (await seedDemo(db, 'mine-password-123')) as typeof seed;
});

afterAll(async () => {
  await app?.close();
});

describe('My leads: counts, filters and search', () => {
  let closedPhone = '';
  let closedId = '';

  beforeAll(async () => {
    await lead(); // fresh, new, on the clock
    await lead({ propertyType: 'VILLA', campaignId: await campaign('WEBSITE') }); // fresh, new
    const cb = await lead();
    await act(cb.id, { action: 'CALL_BACK', callbackAt: new Date(Date.now() + 3600_000).toISOString() });
    // That callback is now due.
    await db.update(leads).set({ callbackAt: new Date(Date.now() - 60_000) }).where(eq(leads.id, cb.id));
    const later = await lead({ kind: 'COLD' });
    await act(later.id, { action: 'CALL_BACK', callbackAt: new Date(Date.now() + 86_400_000).toISOString() });
    const int = await lead({ kind: 'COLD', propertyType: 'VILLA' });
    await act(int.id, { action: 'INTERESTED' });
    const gone = await lead();
    await act(gone.id, { action: 'NOT_INTERESTED', lostReason: 'BOUGHT_ELSEWHERE', note: 'Bought elsewhere' });
    closedPhone = gone.phone;
    closedId = gone.id;
    // Someone else's lead never shows.
    await lead({}, 'karim');
  });

  it('counts match the rows for every type and status', async () => {
    const c = await counts();
    for (const kind of ['ALL', 'FRESH', 'COLD'] as const) {
      const k = kind === 'ALL' ? {} : { kind };
      const b = c[kind];
      expect((await list({ ...k, open: 'true' })).length, `${kind} open`).toBe(b.open);
      expect((await list({ ...k, closed: 'true' })).length, `${kind} closed`).toBe(b.closed);
      expect((await list({ ...k, needsAction: 'true' })).length, `${kind} needs action`).toBe(b.needsAction);
      for (const status of LEAD_STATUSES) {
        expect((await list({ ...k, status })).length, `${kind} ${status}`).toBe(b.byStatus[status]);
      }
    }
    // The type control's counts are the open ones.
    expect(c.ALL.open).toBe(c.FRESH.open + c.COLD.open);
    expect(c).toMatchObject({ fresh: c.FRESH.open, cold: c.COLD.open, callbacks: 2 });
  });

  it('needs action: the clock is running, or a callback is due', async () => {
    const rows = await list({ needsAction: 'true' });
    expect(rows.every((r) => r.clockDeadline || (r.status === 'CALL_BACK' && new Date(r.callbackAt!) <= new Date()))).toBe(true);
    expect(rows.some((r) => r.status === 'CALL_BACK')).toBe(true);
    expect(rows.some((r) => r.kind === 'COLD')).toBe(false); // the cold callback isn't due until tomorrow
    expect((await counts()).needsAction).toBe(rows.length);
  });

  it('closed holds only the salesman’s own Not interested and Done deal leads', async () => {
    const rows = await list({ closed: 'true' });
    expect(rows.map((r) => r.id)).toEqual([closedId]);
    expect((await list({ closed: 'true' }, 'mona')).length).toBe(0);
    expect((await list({}, 'karim')).every((r) => r.holder?.id === U('karim'))).toBe(true);
  });

  it('search finds a closed lead by the last 4 digits of its phone, and counts follow it', async () => {
    const q = closedPhone.slice(-4);
    const rows = await list({ q });
    expect(rows.map((r) => r.id)).toContain(closedId);
    const c = await counts({ q });
    expect(c.ALL.closed).toBe(1);
    expect(c.ALL.open + c.ALL.closed).toBe(rows.length);
    // The badges at the top ignore the search.
    expect(c.callbacks).toBe(2);
  });

  it('Filters: property type, source and assigned date narrow both the list and the counts', async () => {
    const villas = await counts({ propertyType: 'VILLA' });
    expect(villas.ALL.open).toBe(2);
    expect(villas.FRESH.open).toBe(1);
    expect(villas.COLD.byStatus.INTERESTED).toBe(1);
    expect((await list({ propertyType: 'VILLA', open: 'true' })).length).toBe(2);

    const web = await counts({ source: 'WEBSITE' });
    expect(web.ALL.open).toBe(1);
    expect((await list({ source: 'WEBSITE' })).length).toBe(1);

    const total = (await counts()).ALL;
    expect((await counts({ assigned: 'TODAY' })).ALL.open).toBe(total.open);
    expect((await counts({ assigned: 'WEEK' })).ALL.open).toBe(total.open);
    // Move one lead to last month: it leaves Today and This week and shows under Older.
    const [one] = await list({ status: 'INTERESTED' });
    await db.update(leads).set({ assignedAt: sql`now() - interval '40 days'` }).where(eq(leads.id, one.id));
    expect((await counts({ assigned: 'TODAY' })).ALL.open).toBe(total.open - 1);
    expect((await counts({ assigned: 'OLDER' })).ALL.open).toBe(1);
    expect((await list({ assigned: 'OLDER' })).map((r) => r.id)).toEqual([one.id]);
  });

  it('pages, and sorts the clock first, then callbacks by time, then newest', async () => {
    const all = await list({ open: 'true' });
    const y = await as('youssef');
    const p1 = (await y.get('/api/leads').query({ view: 'myLeads', open: 'true', limit: '2' }).expect(200)).body;
    expect(p1.nextCursor).toBeTruthy();
    const p2 = (await y.get('/api/leads').query({ view: 'myLeads', open: 'true', limit: '2', cursor: p1.nextCursor }).expect(200)).body;
    expect([...p1.items, ...p2.items].map((r: LeadSummary) => r.id)).toEqual(all.slice(0, 4).map((r) => r.id));
    const firstNoClock = all.findIndex((r) => !r.clockDeadline);
    expect(all.slice(firstNoClock).every((r) => !r.clockDeadline)).toBe(true);
  });

  it('rejects bad filter values', async () => {
    const y = await as('youssef');
    await y.get('/api/leads/counts').query({ assigned: 'YESTERDAY' }).expect(400);
    await y.get('/api/leads').query({ view: 'myLeads', needsAction: 'yes' }).expect(400);
  });
});

describe('view=mine for managers (dashboard "To assign")', () => {
  it('a team leader sees a lead the sales manager just routed to them, and the sales manager sees one from Operations', async () => {
    seq += 1;
    const r = await (await as('ops'))
      .post('/api/leads')
      .send({ phone: `0107${String(2000000 + seq * 41).slice(-7)}`, clientName: `Routed ${seq}`, campaignId: await campaign('FACEBOOK'), propertyType: 'APARTMENT' });
    expect(r.status).toBe(201);
    const id = r.body.id as string;
    await (await as('ops')).post(`/api/leads/${id}/assign`).send({ toUserId: U('omar') }).expect(201);
    const sm = (await (await as('omar')).get('/api/leads').query({ view: 'mine', stage: 'SALES_MANAGER' }).expect(200)).body.items as LeadSummary[];
    expect(sm.map((l) => l.id)).toContain(id);
    await (await as('omar')).post(`/api/leads/${id}/assign`).send({ toUserId: U('mahmoud') }).expect(201);
    const tl = (await (await as('mahmoud')).get('/api/leads').query({ view: 'mine', stage: 'TEAM_LEADER' }).expect(200)).body.items as LeadSummary[];
    expect(tl.map((l) => l.id)).toContain(id);
    // My leads stays salesman-only.
    const mineAsSalesman = (await (await as('mahmoud')).get('/api/leads').query({ view: 'myLeads' }).expect(200)).body.items as LeadSummary[];
    expect(mineAsSalesman.map((l) => l.id)).not.toContain(id);
  });
});

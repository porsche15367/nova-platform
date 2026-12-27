import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { CollectionDetail, CollectionItem, NotificationItem } from '@nova/shared';
import { resetInfra } from './setup';
import { campaign } from './campaigns';
import { createApp } from '../src/main';
import { seedDemo } from '../src/seed';
import { DB } from '../src/common/tokens';
import type { Db } from '../src/database/db';
import { sql } from 'drizzle-orm';
import { CollectionReminders } from '../src/collections/reminders.service';

let app: INestApplication;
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
async function newLead() {
  phoneSeq += 1;
  const r = await (await as('ops'))
    .post('/api/leads')
    .send({ phone: `0106${String(1000000 + phoneSeq).slice(-7)}`, clientName: `Collect Client ${phoneSeq}`, campaignId: await campaign('FACEBOOK'), propertyType: 'APARTMENT' });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body.id as string;
}

async function routeDown(id: string, salesman = 'youssef', sm = 'omar', tl = 'mahmoud') {
  for (const [by, to] of [
    ['ops', sm],
    [sm, tl],
    [tl, salesman],
  ]) {
    const r = await (await as(by)).post(`/api/leads/${id}/assign`).send({ toUserId: U(to) });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
  }
}

async function uploadPages(who: string, n = 5) {
  const ids: string[] = [];
  for (let i = 0; i < n; i++) {
    const r = await (await as(who))
      .post('/api/attachments')
      .attach('file', Buffer.from(`%PDF-1.4 page ${i}`), { filename: `page${i + 1}.pdf`, contentType: 'application/pdf' });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    ids.push(r.body.id);
  }
  return ids;
}


const step = (percent: number, months: number | null, date: string | null = null) => ({ percent, months, date });
async function deal(lead: string, action: string, d: object, status = 201, who = 'youssef') {
  const r = await (await as(who)).post(`/api/leads/${lead}/actions`).send({ action, deal: d, contractAttachmentIds: await uploadPages(who) });
  expect(r.status, JSON.stringify(r.body)).toBe(status);
  return r.body.dealId as string;
}

const cairo = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
const plus = (n: number) => new Date(Date.parse(cairo(new Date())) + n * 86_400_000).toISOString().slice(0, 10);
/** 08:00 UTC is 10:00 or 11:00 in Cairo: always after the reminder hour. */
const morning = (day: string) => new Date(`${day}T08:30:00Z`);
const alerts = async (who: string, type: string): Promise<NotificationItem[]> => (await (await as(who)).get(`/api/notifications?type=${type}`).expect(200)).body.items;
const mine = async (who: string, type: string, id: string) => (await alerts(who, type)).filter((n) => n.data['dealId'] === id).length;
const view = async (v: string): Promise<CollectionItem[]> => (await (await as('finance')).get(`/api/collections?view=${v}&q=Collect Project`).expect(200)).body.items;
const get = async (id: string, who = 'finance'): Promise<CollectionDetail> => (await (await as(who)).get(`/api/collections/${id}`).expect(200)).body;
const post = async (id: string, what: string, b: object, status = 201, who = 'finance') => (await (await as(who)).post(`/api/collections/${id}/${what}`).send(b).expect(status)).body;
const pay = async (id: string, amount: number, status = 201) => post(id, 'payments', { paidOn: plus(0), amount, proofId: (await uploadPages('finance', 1))[0] }, status);
const sweep = (at: Date) => app.get(CollectionReminders).sweep(at);

let project = '';
let n = 0;
/** A done deal of 1,000,000: 5% ten days ago, 5% in 100 days, the rest later. */
async function sold(due = plus(-10)) {
  const ops = await as('ops');
  n += 1;
  const unit = (await ops.post('/api/inventory/properties').send({ projectId: project, code: `C-${n}`, propertyType: 'APARTMENT', price: 1_000_000 }).expect(201)).body.id;
  const plan = (await ops.post(`/api/inventory/projects/${project}/plans`).send({ name: `Plan ${n}`, steps: [step(500, null, due), step(500, null, plus(100)), step(9000, 24)] }).expect(201)).body.id;
  const lead = await newLead();
  await routeDown(lead);
  return deal(lead, 'DONE_DEAL', { propertyId: unit, value: 1_000_000, plan: { planId: plan } });
}

beforeAll(async () => {
  await resetInfra();
  app = await createApp();
  await app.init();
  seed = (await seedDemo(app.get(DB), 'collect-password-123')) as typeof seed;
  const ops = await as('ops');
  const dev = (await ops.post('/api/inventory/developers').send({ name: 'Collect Dev' }).expect(201)).body.id;
  project = (await ops.post('/api/inventory/projects').send({ developerId: dev, name: 'Collect Project' }).expect(201)).body.id;
});
afterAll(async () => {
  await app?.close();
});

describe('collections', () => {
  it('only the accountant records; the CEO and GM look, and nobody in sales can', async () => {
    const id = await sold();
    expect((await get(id, 'gm')).next).toEqual({ amount: 5_000_000, dueDate: plus(-10), daysLate: 10 });
    await post(id, 'remind', { at: new Date(Date.now() + 9e7).toISOString(), reason: 'client is travelling' }, 403, 'gm');
    for (const who of ['youssef', 'ops', 'omar']) await (await as(who)).get('/api/collections/summary').expect(403);
    await (await as('finance')).put(`/api/deals/${id}/status`).send({ status: 'CANCELLED', reason: 'The client changed their mind' }).expect(200);
    expect((await get(id)).open).toBe(false);
    expect(await view('now')).toHaveLength(0);
  });

  it('follows the deal until the client has paid 10%, counting part payments and proof', async () => {
    const id = await sold();
    expect((await view('now')).map((x) => x.dealId)).toEqual([id]);
    const proof = (await uploadPages('youssef', 1))[0];
    expect((await post(id, 'payments', { paidOn: plus(0), amount: 100, proofId: proof }, 400)).code).toBe('PROOF');
    await post(id, 'payments', { paidOn: plus(1), amount: 100, proofId: proof }, 400);
    let d: CollectionDetail = await pay(id, 3_000_000);
    expect([d.next?.amount, d.installments[0].paid, d.next?.dueDate]).toEqual([2_000_000, 3_000_000, plus(-10)]);
    d = await pay(id, 4_000_000);
    expect([d.next, d.open]).toEqual([{ amount: 3_000_000, dueDate: plus(100), daysLate: 0 }, true]);
    expect((await view('later')).map((x) => x.dealId)).toContain(id);
    d = await pay(id, 3_000_000);
    expect(d.open).toBe(false);
    expect((await pay(id, 95_000_000, 409)).code).toBe('OVER_PRICE');
    // The agreement needs more than 10%: the accountant follows it further. A mistake is removed with a reason.
    await (await as('finance')).put(`/api/collections/${id}/follow`).send({ percent: 2_000 }).expect(200);
    expect((await get(id)).open).toBe(true);
    d = (await (await as('finance')).post(`/api/collections/payments/${d.payments[0].id}/remove`).send({ reason: 'Entered twice' }).expect(201)).body;
    expect([d.paid, d.payments[0].removed?.reason, d.history.map((h) => h.type)]).toEqual([
      7_000_000,
      'Entered twice',
      ['PAYMENT_REMOVED', 'FOLLOW_CHANGED', 'PAYMENT_ADDED', 'PAYMENT_ADDED', 'PAYMENT_ADDED'],
    ]);
    const db = app.get<Db>(DB);
    for (const q of [sql`update collection_events set data = '{}'`, sql`update client_payments set amount = 1`, sql`delete from client_payments`]) await expect(db.execute(q)).rejects.toThrow();
    // The proof opens for Finance, not for the salesman who sold the unit.
    await (await as('gm')).get(`/api/attachments/${d.payments[1].proofId}/url`).expect(200);
    await (await as('youssef')).get(`/api/attachments/${d.payments[1].proofId}/url`).expect(403);
  });

  it('rings on the due morning, comes back every morning, and waits when told to', async () => {
    const id = await sold(plus(3));
    await sweep(morning(plus(2)));
    expect(await mine('finance', 'COLLECT_DUE', id)).toBe(0);
    await sweep(new Date(`${plus(3)}T05:00:00Z`));
    expect(await mine('finance', 'COLLECT_DUE', id)).toBe(0);
    await Promise.all([sweep(morning(plus(3))), sweep(morning(plus(3)))]);
    expect(await mine('finance', 'COLLECT_DUE', id)).toBe(1);
    expect((await alerts('finance', 'COLLECT_DUE')).find((x) => x.data['dealId'] === id)?.urgent).toBe(true);
    await sweep(new Date(morning(plus(3)).getTime() + 3_600_000));
    expect(await mine('finance', 'COLLECT_DUE', id)).toBe(1);
    await sweep(morning(plus(4)));
    expect(await mine('finance', 'COLLECT_DUE', id)).toBe(2);

    const at = `${plus(8)}T12:15:00Z`;
    expect((await post(id, 'remind', { at: new Date(Date.now() - 1000).toISOString(), reason: 'too late' }, 400)).code).toBe('REMIND_PAST');
    const d: CollectionDetail = await post(id, 'remind', { at, reason: 'client is travelling' });
    expect([d.remind?.reason, d.next?.dueDate, d.history[0].type]).toEqual(['client is travelling', plus(3), 'REMIND_AGAIN']);
    await sweep(morning(plus(6)));
    await sweep(morning(plus(8)));
    expect(await mine('finance', 'COLLECT_DUE', id)).toBe(2);
    await sweep(new Date(at));
    expect(await mine('finance', 'COLLECT_DUE', id)).toBe(3);
    await sweep(morning(plus(9)));
    expect(await mine('finance', 'COLLECT_DUE', id)).toBe(4);
    // Paid: quiet again.
    await pay(id, 5_000_000);
    expect((await get(id)).remind).toBeNull();
    await sweep(morning(plus(10)));
    expect(await mine('finance', 'COLLECT_DUE', id)).toBe(4);
  });

  it('tells the salesman once when their client is a week late, without the commission', async () => {
    const id = await sold(plus(1));
    await post(id, 'remind', { at: `${plus(300)}T10:00:00Z`, reason: 'keep it quiet' });
    await (await as('finance')).post(`/api/deals/${id}/plan/check`).send({ version: 1, ok: true }).expect(201);
    await sweep(morning(plus(7)));
    expect(await mine('youssef', 'CLIENT_LATE', id)).toBe(0);
    await sweep(morning(plus(8)));
    await sweep(morning(plus(9)));
    expect(await mine('youssef', 'CLIENT_LATE', id)).toBe(1);
  });

  it('tells whoever has the client now, once someone else took them over', async () => {
    const id = await sold(plus(1));
    await (await as('finance')).post(`/api/deals/${id}/plan/check`).send({ version: 1, ok: true }).expect(201);
    const { rows } = await app.get(DB).execute(sql`select lead_id from deals where id = ${id}`);
    const mona = (await app.get(DB).execute(sql`select id from users where email = 'mona@nova.test'`)).rows[0].id;
    await (await as('mahmoud')).post(`/api/leads/${rows[0].lead_id}/assign`).send({ toUserId: mona, reason: 'Youssef is busy' }).expect(201);
    await sweep(morning(plus(8)));
    expect(await mine('mona', 'CLIENT_LATE', id)).toBe(1);
    expect(await mine('youssef', 'CLIENT_LATE', id)).toBe(0);
  });

  it('many at once arrive as one alert', async () => {
    const ids = [];
    for (let k = 0; k < 4; k++) ids.push(await sold(plus(20)));
    const before = (await alerts('finance', 'COLLECT_MANY')).length;
    await sweep(morning(plus(20)));
    expect((await alerts('finance', 'COLLECT_MANY')).length).toBe(before + 1);
    expect(await mine('finance', 'COLLECT_DUE', ids[0])).toBe(0);
    const s = (await (await as('finance')).get('/api/collections/summary').expect(200)).body;
    expect(s.plan).toBeGreaterThanOrEqual(4);
  });
});

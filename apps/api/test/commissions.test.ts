import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { addMonths, type AccountItem, type CollectionDetail, type CommissionRow, type CommissionSummary, type DealCommission, type DeveloperOwed, type EntryItem, type PaymentDetail, type TeamMemberOwed, type TeamOwedList, type TeamRates, type ExpectedCommission, type ExpectedRow, type TermsItem } from '@nova/shared';
import { resetInfra } from './setup';
import { campaign } from './campaigns';
import { createApp } from '../src/main';
import { seedDemo } from '../src/seed';
import { DB } from '../src/common/tokens';
import { sql } from 'drizzle-orm';
import type { Db } from '../src/database/db';
import { CommissionReminders } from '../src/finance/commission-forecast.service';
import { CommissionFiller } from '../src/finance/commissions.service';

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
const get = async (id: string, who = 'finance'): Promise<CollectionDetail> => (await (await as(who)).get(`/api/collections/${id}`).expect(200)).body;
const post = async (id: string, what: string, b: object, status = 201, who = 'finance') => (await (await as(who)).post(`/api/collections/${id}/${what}`).send(b).expect(status)).body;
const pay = async (id: string, amount: number, status = 201) => post(id, 'payments', { paidOn: plus(0), amount, proofId: (await uploadPages('finance', 1))[0] }, status);

let project = '';
let dev = '';
let db: Db;
const pgError = (q: ReturnType<typeof sql>) => db.execute(q).then(() => 'accepted', (e) => (e.cause ?? e).message as string);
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

const read = async (path: string) => (await (await as('finance')).get(`/api/finance/${path}`).expect(200)).body;
const send = async (path: string, b: object, status = 201, method: 'post' | 'put' = 'post') => (await (await as('finance'))[method](`/api/finance/${path}`).send(b).expect(status)).body;
const commission = async (id: string): Promise<DealCommission> => read(`commissions/deals/${id}`);
const states = async (id: string) => (await commission(id)).parts.map((p) => [p.state, p.amount, p.left]);
let accounts: AccountItem[] = [];
const acc = (code: string) => accounts.find((x) => x.code === code)!.id;
/** The deals and the tree say the same. */
async function agree(): Promise<CommissionSummary> {
  const s: CommissionSummary = await read('commissions/summary');
  expect(s.owed).toBe(s.books);
  return s;
}
const receive = (parts: Array<[string, number]>, extra: object = {}, status = 201) =>
  send('commissions/receipts', { payer: 'Collect Dev', date: plus(0), accountId: acc('1102'), withheld: 0, parts: parts.map(([id, amount]) => ({ id, amount })), ...extra }, status);
const earn = (part: string, status = 201, b: object = { date: plus(0) }) => send(`commissions/parts/${part}/earn`, b, status);
const half = [{ clientPercent: 500, share: 5000, days: 30 }, { clientPercent: 1000, share: 5000, days: 30 }];
const setTerms = (b: object, status = 200) => send('commissions/terms', { developerId: dev, projectId: null, rate: 250, parts: half, ...b }, status, 'put');
/** A deal of 1,000,000 whose client paid 5%, so half of the 25,000 commission is in the books. */
async function earned() {
  const id = await sold();
  await app.get(CommissionFiller).sweep();
  await pay(id, 50_000_00);
  const [p1, p2] = (await commission(id)).parts;
  await earn(p1.id);
  return { id, p1: p1.id, p2: p2.id };
}

beforeAll(async () => {
  await resetInfra();
  app = await createApp();
  await app.init();
  db = app.get(DB);
  seed = (await seedDemo(db, 'collect-password-123')) as typeof seed;
  const ops = await as('ops');
  dev = (await ops.post('/api/inventory/developers').send({ name: 'Collect Dev' }).expect(201)).body.id;
  project = (await ops.post('/api/inventory/projects').send({ developerId: dev, name: 'Collect Project' }).expect(201)).body.id;
  await (await as('finance')).put('/api/finance/books').send({ startMonth: addMonths(plus(0).slice(0, 7), -2) }).expect(200);
  accounts = await read('accounts');
});
afterAll(async () => {
  await app?.close();
});

describe('commissions', () => {
  it('are missing until the developer’s terms are set, and then keep them', async () => {
    const before = (await read('commissions/summary')).missing;
    const id = await sold();
    expect((await commission(id)).amount).toBeNull();
    expect((await read('commissions/summary')).missing).toBe(before + 1);
    expect((await read('commissions?view=MISSING&q=Collect Project')).items.map((x: CommissionRow) => x.dealId)).toContain(id);
    expect((await setTerms({ parts: [{ ...half[0], share: 4000 }, half[1]] }, 409)).code).toBe('COMMISSION_PARTS');
    await setTerms({});
    expect(await states(id)).toEqual([['WAITING', 12_500_00, 12_500_00], ['WAITING', 12_500_00, 12_500_00]]);

    // A project's own terms come first, for new deals only.
    await setTerms({ projectId: project, rate: 300, parts: [{ clientPercent: 1000, share: 10_000, days: 15 }] });
    const next = await sold();
    await app.get(CommissionFiller).sweep();
    expect(await states(next)).toEqual([['WAITING', 30_000_00, 30_000_00]]);
    expect((await commission(id)).amount).toBe(25_000_00);
    const own = ((await read('commissions/terms')) as TermsItem[]).find((t) => t.project)!;
    await (await as('finance')).delete(`/api/finance/commissions/terms/${own.id}`).expect(200);
  });

  it('are earned part by part, only when the client has paid enough', async () => {
    const id = await sold();
    await app.get(CommissionFiller).sweep();
    const [p1, p2] = (await commission(id)).parts;
    expect((await earn(p1.id, 409)).code).toBe('COMMISSION_NOT_REACHED');
    await pay(id, 49_999_00);
    expect((await states(id))[0][0]).toBe('WAITING');
    await pay(id, 1_00);
    expect((await states(id)).map((s) => s[0])).toEqual(['READY', 'WAITING']);
    const both = await Promise.all([1, 2].map(async () => (await as('finance')).post(`/api/finance/commissions/parts/${p1.id}/earn`).send({ date: plus(0) })));
    expect(both.map((r) => r.status).sort()).toEqual([201, 409]);
    const d = await commission(id);
    expect(d.parts[0]).toMatchObject({ state: 'EARNED', left: 12_500_00, earnedOn: plus(0), dueDate: plus(30) });
    expect((await earn(p2.id, 409)).code).toBe('COMMISSION_NOT_REACHED');
    // The payment that earned it can't be taken away underneath.
    const paid = (await get(id)).payments[0].id;
    expect((await (await as('finance')).post(`/api/collections/payments/${paid}/remove`).send({ reason: 'Wrong one' }).expect(409)).body.code).toBe('COMMISSION_EARNED');
    await agree();
  });

  it('are owed until paid, in parts and with tax held back, never more than is left', async () => {
    const x = await earned();
    const y = await earned();
    expect((await receive([[x.p1, 12_500_01]], {}, 409)).code).toBe('COMMISSION_OVER');
    expect((await receive([[x.p2, 1]], {}, 409)).code).toBe('COMMISSION_STATE');
    const tax = async () => Number((await db.execute(sql`select coalesce(sum(debit - credit), 0) as n from finance_month_totals where account_id = ${acc('1204')}`)).rows[0].n);
    const was = await tax();
    await receive([[x.p1, 12_500_00], [y.p1, 5_000_00]], { withheld: 875_00 });
    expect((await tax()) - was).toBe(875_00);
    expect((await states(x.id))[0]).toEqual(['RECEIVED', 12_500_00, 0]);
    expect((await states(y.id))[0]).toEqual(['EARNED', 12_500_00, 7_500_00]);
    const all = await Promise.all([1, 2].map(async () => (await as('finance')).post('/api/finance/commissions/receipts').send({ payer: 'Collect Dev', date: plus(0), accountId: acc('1102'), withheld: 0, parts: [{ id: y.p1, amount: 7_500_00 }] })));
    expect(all.map((r) => r.status).sort()).toEqual([201, 409]);
    await agree();
  });

  it('are owed again when a cheque bounces', async () => {
    const x = await earned();
    await receive([[x.p1, 12_500_00]], { accountId: null, withheld: 500_00, cheque: { number: '77', bank: 'CIB', dueDate: plus(10) } });
    let d = await commission(x.id);
    expect(d.parts[0].left).toBe(0);
    expect(d.receipts.map((r) => [r.amount, r.undone, r.cheque?.number ?? null]).sort()).toEqual([[12_000_00, false, '77'], [500_00, false, null]]);
    const cheque = d.receipts.find((r) => r.cheque)!.cheque!.id;
    await send(`cheques/${cheque}/bounce`, { date: plus(0), reason: 'No funds' });
    expect((await commission(x.id)).parts[0].left).toBe(12_000_00);
    await agree();
    // Paid another way, so the old cheque can't count again.
    await receive([[x.p1, 12_000_00]]);
    expect((await send(`cheques/${cheque}/undo`, { reason: 'Try again' }, 409)).code).toBe('COMMISSION_OVER');
    d = await commission(x.id);
    expect(d.receipts.find((r) => r.cheque)!.undone).toBe(true);
    await agree();
  });

  it('can be corrected by undoing the entry, before anything is paid', async () => {
    const x = await earned();
    const entry = ((await read('entries?limit=5')).items as EntryItem[]).find((e) => e.commissionDealId === x.id)!;
    await receive([[x.p1, 100]], { accountId: null, withheld: 100 });
    expect((await send(`entries/${entry.id}/reverse`, { date: plus(0), reason: 'Mistake' }, 409)).code).toBe('COMMISSION_PAID');
    const y = await earned();
    const other = ((await read('entries?limit=5')).items as EntryItem[]).find((e) => e.commissionDealId === y.id)!;
    await send(`entries/${other.id}/reverse`, { date: plus(0), reason: 'Mistake' });
    expect((await states(y.id))[0][0]).toBe('READY');
    await send(`commissions/deals/${y.id}`, { parts: [{ clientPercent: 500, amount: 9_000_00, days: 10 }] }, 200, 'put');
    expect(await states(y.id)).toEqual([['READY', 9_000_00, 9_000_00]]);
    await agree();
  });

  it('keep what was earned when the rest is changed or the deal is cancelled', async () => {
    const x = await earned();
    const d: DealCommission = await send(`commissions/deals/${x.id}`, { parts: [{ clientPercent: 1000, amount: 20_000_00, days: 5 }] }, 200, 'put');
    expect(d.parts.map((p) => [p.state, p.amount])).toEqual([['EARNED', 12_500_00], ['WAITING', 20_000_00]]);
    await db.execute(sql`update deals set finance_status = 'CANCELLED' where id = ${x.id}`);
    expect((await states(x.id)).map((s) => s[0])).toEqual(['EARNED', 'CLOSED']);
    expect((await earn(d.parts[1].id, 409)).code).toBe('COMMISSION_STATE');
    await receive([[x.p1, 12_500_00]]);
    await agree();
    expect(await pgError(sql`update commission_parts set amount = 1 where id = ${x.p1}`)).toContain('FIN_COMMISSION_STATE');
    expect(await pgError(sql`delete from commission_receipt_parts where part_id = ${x.p1}`)).toContain('FIN_COMMISSION_STATE');
  });

  it('from before the books count with the opening balances', async () => {
    const id = await sold();
    await app.get(CommissionFiller).sweep();
    const [p1] = (await commission(id)).parts;
    const s = await agree();
    expect((await earn(p1.id, 409, { opening: true, date: plus(0), left: 1 })).code).toBe('OPENING_DATE');
    await earn(p1.id, 201, { opening: true, date: plus(-120), left: 4_000_00 });
    expect((await commission(id)).parts[0]).toMatchObject({ state: 'EARNED', opening: true, left: 4_000_00, received: 8_500_00 });
    expect(await read('commissions/summary')).toMatchObject({ owed: s.owed + 4_000_00, late: s.late + 4_000_00, books: s.books });
    await send(`commissions/parts/${p1.id}/unearn`, {});
    expect((await commission(id)).parts[0]).toMatchObject({ state: 'WAITING', opening: false, received: 0 });
    await earn(p1.id, 201, { opening: true, date: plus(-120), left: 4_000_00 });
    await receive([[p1.id, 4_000_00]]);
    expect((await send(`commissions/parts/${p1.id}/unearn`, {}, 409)).code).toBe('COMMISSION_PAID');
    const owed: DeveloperOwed[] = await read('commissions/developers');
    const mine = owed.find((o) => o.developer === 'Collect Dev');
    const rows: CommissionRow[] = (await read('commissions?view=OWED&developer=collect dev&limit=100')).items;
    expect(rows.reduce((n, r) => n + r.part!.left, 0)).toBe(mine?.owed ?? 0);
  });

  it('are expected in the month their money should come', async () => {
    const where = async (id: string) => {
      const { buckets }: ExpectedCommission = await read('commissions/expected?developer=collect dev');
      const found: Array<[number, string, string | null]> = [];
      for (const b of buckets) {
        const rows: ExpectedRow[] = await read(`commissions/expected/${b.bucket}?developer=collect dev`);
        expect(rows.length).toBe(b.parts);
        expect(rows.reduce((s, r) => s + r.part.left, 0)).toBe(b.expected);
        for (const r of rows) if (r.dealId === id) found.push([r.part.position, b.bucket, r.day]);
      }
      return found.sort((x, y) => x[0] - y[0]);
    };
    const month = (k: number) => plus(k).slice(0, 7);
    const id = await sold();
    await app.get(CommissionFiller).sweep();
    // The first installment is ten days late, so nobody knows when its part comes.
    expect(await where(id)).toEqual([[0, 'LATE', plus(20)], [1, month(130), plus(130)]]);
    const noon = `${plus(40)}T10:00:00.000Z`;
    await post(id, 'remind', { at: noon, reason: 'Client is travelling' });
    expect((await where(id))[0]).toEqual([0, month(70), plus(70)]);
    await pay(id, 50_000_00);
    expect((await where(id))[0]).toEqual([0, month(30), plus(30)]);
    const [p1, p2] = (await commission(id)).parts;
    await earn(p1.id, 201, { date: plus(-40) });
    expect((await where(id))[0]).toEqual([0, 'LATE', plus(-10)]);
    expect((await send(`commissions/parts/${p2.id}/remind`, { at: noon, reason: 'Not yet' }, 409)).code).toBe('COMMISSION_STATE');
    const d: DealCommission = await send(`commissions/parts/${p1.id}/remind`, { at: noon, reason: 'They pay next month' });
    expect(d.parts[0]).toMatchObject({ remind: { at: noon, reason: 'They pay next month' }, daysLate: 10 });
    expect((await where(id))[0]).toEqual([0, month(40), plus(40)]);
    await receive([[p1.id, 12_500_00]]);
    expect(await where(id)).toEqual([[1, month(130), plus(130)]]);
    await db.execute(sql`delete from deal_payment_plans where deal_id = ${id}`);
    expect(await where(id)).toEqual([[1, 'NO_PLAN', null]]);
    const all: ExpectedCommission = await read('commissions/expected');
    expect(all.developers).toContain('Collect Dev');
    expect(all.projects).toContain('Collect Project');
    expect(((await read(`commissions/expected?teamId=${all.teams[0].id}`)) as ExpectedCommission).buckets.length).toBeGreaterThan(0);
  });

  it('are asked about at 10:00, and again every morning or when the accountant said', async () => {
    const sweep = (at: string) => app.get(CommissionReminders).sweep(new Date(at));
    const rang = async () => {
      const { rows } = await db.execute(sql`delete from notifications where user_id = ${U('finance')} and type::text like 'COMMISSION%' returning type, data->>'dealId' as deal`);
      return rows.map((r) => [r.type, r.deal ?? null]);
    };
    const ring = async (at: string) => (await sweep(at), rang());
    // Everything older is answered, so only this deal rings.
    await db.execute(sql`insert into commission_reminders (part_id, company_id, last_sent_at) select id, company_id, 'infinity' from commission_parts on conflict (part_id) do update set last_sent_at = 'infinity'`);
    const id = await sold();
    await app.get(CommissionFiller).sweep();
    const early = (k: number) => `${plus(k)}T05:00:00Z`;
    const later = (k: number) => `${plus(k)}T09:00:00Z`;
    expect(await ring(later(0))).toEqual([]);
    await pay(id, 50_000_00);
    expect(await ring(early(1))).toEqual([]);
    await Promise.all([sweep(later(1)), sweep(later(1))]);
    expect(await rang()).toEqual([['COMMISSION_READY', id]]);
    expect(await ring(later(1))).toEqual([]);
    expect(await ring(later(2))).toEqual([['COMMISSION_READY', id]]);
    const [p1] = (await commission(id)).parts;
    await earn(p1.id);
    expect(await ring(later(29))).toEqual([]);
    expect(await ring(later(30))).toEqual([['COMMISSION_DUE', id]]);
    expect(await ring(early(31))).toEqual([]);
    await send(`commissions/parts/${p1.id}/remind`, { at: `${plus(35)}T12:00:00.000Z`, reason: 'They asked for a week' });
    expect(await ring(later(33))).toEqual([]);
    expect(await ring(`${plus(35)}T12:01:00Z`)).toEqual([['COMMISSION_DUE', id]]);
    await receive([[p1.id, 12_500_00]]);
    expect(await ring(later(40))).toEqual([]);
  });

  it('are shared by the team at the percentages in force when the deal closed', async () => {
    const rate = async (who: string, b: object, status = 201) => (await (await as(who)).post('/api/finance/team/rates').send({ startsOn: plus(-30), reason: 'Agreed', ...b }).expect(status)).body;
    const rates = async (who = 'finance'): Promise<TeamRates> => (await (await as(who)).get('/api/finance/team/rates').expect(200)).body;
    const team = async (id: string) => Object.fromEntries((await commission(id)).team.map((m) => [m.role, m.percent]));
    const owed = async () => -Number((await db.execute(sql`select coalesce(sum(debit - credit), 0) as n from finance_month_totals where account_id = ${acc('2102')}`)).rows[0].n);
    expect((await rates()).roles.every((r) => r.percent === null)).toBe(true);

    // Nothing is made up: with no percentages the commission is booked and the share waits.
    const x = await earned();
    expect((await commission(x.id)).team.map((m) => m.role)).toEqual(expect.arrayContaining(['SALESMAN', 'TEAM_LEADER', 'SALES_MANAGER']));
    expect((await commission(x.id)).parts[0].share).toBeNull();
    expect((await send(`commissions/parts/${x.p1}/share`, { date: plus(0) }, 409)).code).toBe('SHARE_NOT_SET');
    const waiting = (await read('commissions/summary')).shares;
    expect((await read('commissions?view=SHARES&limit=100')).items.map((r: CommissionRow) => r.dealId)).toContain(x.id);

    await rate('finance', { role: 'SALESMAN', percent: 2000 }, 403);
    await rate('youssef', { role: 'SALESMAN', percent: 2000 }, 403);
    for (const [role, percent] of [['SALESMAN', 2000], ['TEAM_LEADER', 700], ['SALES_MANAGER', 500], ['DIRECTOR', 0], ['GM', 0]] as const) expect(await rate('ceo', { role, percent })).toEqual({ status: 'APPROVED' });
    let d: DealCommission = await send(`commissions/parts/${x.p1}/share`, { date: plus(0) });
    expect(d.parts[0].share).toMatchObject({ total: 4_000_00 });
    expect(d.parts[0].share!.people.map((p) => p.amount).sort((p, q) => q - p)).toEqual([2_500_00, 875_00, 625_00]);
    expect((await read('commissions/summary')).shares).toBe(waiting - 1);
    const was = await owed();
    expect((await send(`commissions/parts/${x.p1}/share`, { date: plus(0) }, 409)).code).toBe('SHARE_STATE');

    // The GM asks, and nothing changes until the CEO says yes.
    const person = { userId: U('youssef'), percent: 2500, reason: 'Huge deals' };
    expect(await rate('gm', person)).toEqual({ status: 'PENDING' });
    await rate('gm', person);
    const { pending } = await rates('gm');
    expect(pending).toMatchObject([{ person: { id: U('youssef') }, percent: 2500, was: null, status: 'PENDING' }]);
    expect((await team(x.id)).SALESMAN).toBe(2000);
    await (await as('gm')).post(`/api/finance/team/rates/${pending[0].id}/decide`).send({ approve: true }).expect(403);
    await (await as('ceo')).post(`/api/finance/team/rates/${pending[0].id}/decide`).send({ approve: true }).expect(201);
    expect((await (await as('ceo')).post(`/api/finance/team/rates/${pending[0].id}/decide`).send({ approve: false }).expect(409)).body.code).toBe('SHARE_STATE');
    expect((await rates()).people).toMatchObject([{ id: U('youssef'), percent: 2500 }]);

    // Both are booked together now, and a deal's own percentage comes first. A later start leaves this deal alone.
    const id = await sold();
    await app.get(CommissionFiller).sweep();
    await rate('ceo', { userId: U('youssef'), percent: 9000, startsOn: plus(1) });
    await (await as('ceo')).post('/api/finance/team/rates').send({ userId: U('mahmoud'), dealId: id, percent: 1000, reason: 'Closed it with them' }).expect(201);
    expect(await team(id)).toMatchObject({ SALESMAN: 2500, TEAM_LEADER: 1000, SALES_MANAGER: 500 });
    await pay(id, 50_000_00);
    const [p1] = (await commission(id)).parts;
    await earn(p1.id);
    d = await commission(id);
    expect(d.parts[0].share!.total).toBe(5_000_00);
    expect((await owed()) - was).toBe(5_000_00);

    // Undone in order: the share first, then the commission.
    expect((await send(`entries/${d.parts[0].entryId}/reverse`, { date: plus(0), reason: 'Mistake' }, 409)).code).toBe('COMMISSION_SHARED');
    await send(`entries/${d.parts[0].share!.entryId}/reverse`, { date: plus(0), reason: 'Mistake' });
    expect((await commission(id)).parts[0].share).toBeNull();
    expect(await owed()).toBe(was);
    await send(`entries/${d.parts[0].entryId}/reverse`, { date: plus(0), reason: 'Mistake' });
    expect((await states(id))[0][0]).toBe('READY');
    expect(await pgError(sql`update commission_shares set amount = 1`)).toContain('FIN_SHARE_STATE');
    expect(await pgError(sql`update commission_rates set percent = 1 where status = 'APPROVED'`)).toContain('FIN_SHARE_STATE');
    const over = await sold();
    await app.get(CommissionFiller).sweep();
    await (await as('ceo')).post('/api/finance/team/rates').send({ userId: U('youssef'), dealId: over, percent: 9900, reason: 'Too much' }).expect(201);
    await pay(over, 50_000_00);
    const [o1] = (await commission(over)).parts;
    await earn(o1.id);
    expect((await send(`commissions/parts/${o1.id}/share`, { date: plus(0) }, 409)).code).toBe('SHARE_OVER');
  });

  it('pay the team as the developer pays, once the CEO approves', async () => {
    const cash = acc('1101');
    const owed = async (who = 'youssef'): Promise<TeamMemberOwed> => read(`team/owed/${U(who)}`);
    const extra = async () => ((await read('team/owed')) as TeamOwedList).extra;
    const prepare = (shares: Array<{ id: string; amount: number }>, status = 201, who = 'youssef') =>
      send('payments', { payee: 'Someone', memo: 'Commission', moneyAccountId: cash, alreadyPaid: false, lines: [], team: { id: U(who), shares } }, status);
    const decide = async (id: string, decision = 'APPROVED', who = 'ceo', status = 201) => {
      const p: PaymentDetail = await read(`payments/${id}`);
      return (await (await as(who)).post('/api/finance/payments/decide').send({ items: [{ id, version: p.version }], decision, reason: 'Checked' }).expect(status)).body;
    };
    await (await as('ceo')).put('/api/finance/approver').send({ userId: U('ceo') }).expect(200);
    const x = await sold();
    await app.get(CommissionFiller).sweep();
    await (await as('ceo')).post('/api/finance/team/rates').send({ userId: U('youssef'), dealId: x, percent: 2500, reason: 'Huge deals' }).expect(201);
    await pay(x, 50_000_00);
    const [part] = (await commission(x)).parts;
    await earn(part.id);
    const id = (await commission(x)).parts[0].share!.entryId;
    const mine = async () => (await owed()).shares.find((s) => s.id === id);
    const before = await extra();
    expect(await mine()).toMatchObject({ amount: 3_125_00, usual: 2000, percent: 2500, paid: 0, waiting: 0, payable: 0 });
    expect((await prepare([{ id, amount: 1 }], 409)).code).toBe('PAYOUT_OVER');

    // Half by transfer allows half. The rest is a cheque, which counts once it clears.
    const half = part.amount / 2;
    const receive = (b: object) => send('commissions/receipts', { payer: 'Dev', date: plus(0), withheld: 0, accountId: null, parts: [{ id: part.id, amount: half }], ...b });
    await receive({ accountId: cash });
    await receive({ cheque: { number: 'TEAM-1', bank: 'CIB', dueDate: plus(0) } });
    expect((await mine())!.payable).toBe(1_562_50);
    expect((await prepare([{ id, amount: 1_562_51 }], 409)).code).toBe('PAYOUT_OVER');
    expect((await prepare([{ id, amount: 100 }], 409, 'finance')).code).toBe('SHARE_STATE');
    // Paying the account without naming the share is refused too.
    expect((await send('payments', { payee: 'Someone', memo: 'Commission', moneyAccountId: cash, alreadyPaid: false, lines: [{ accountId: acc('2102'), amount: before + 1 }] }, 409)).code).toBe('TEAM_ACCOUNT');

    const p = await prepare([{ id, amount: 1_562_50 }]);
    expect(await mine()).toMatchObject({ payable: 0, waiting: 1_562_50 });
    expect((await prepare([{ id, amount: 1 }], 409)).code).toBe('PAYOUT_OVER');
    const d: PaymentDetail = await read(`payments/${p.id}`);
    expect(d).toMatchObject({ amount: 1_562_50, unusual: true, team: { id: U('youssef'), shares: [{ id, percent: 2500, usual: 2000, amount: 3_125_00, paying: 1_562_50 }] } });
    expect(d.payee).toBe(d.team!.name);
    expect((await send(`payments/${p.id}/paid`, { date: plus(0) }, 409)).code).toBe('PAYMENT_STATE');

    // Rejected, it frees the share. Sent again, it takes it back.
    await decide(p.id, 'REJECTED');
    expect((await mine())!.payable).toBe(1_562_50);
    await (await as('finance')).put(`/api/finance/payments/${p.id}`).send({ payee: 'x y', memo: 'Commission again', moneyAccountId: cash, alreadyPaid: false, lines: [], team: { id: U('youssef'), shares: [{ id, amount: 1_000_00 }] } }).expect(200);
    await decide(p.id);
    const paid = await send(`payments/${p.id}/paid`, { date: plus(0) });
    expect(await mine()).toMatchObject({ paid: 1_000_00, waiting: 0, payable: 562_50 });
    expect(await extra()).toBe(before);
    expect((await owed()).payments[0]).toMatchObject({ id: p.id, status: 'PAID', amount: 1_000_00 });
    expect((await send(`entries/${id}/reverse`, { date: plus(0), reason: 'Mistake' }, 409)).code).toBe('SHARE_PAID');

    // The cheque clears, and the rest can go.
    const cheque = (await commission(x)).receipts.find((r) => r.cheque)!.cheque!;
    await send(`cheques/${cheque.id}/clear`, { date: plus(0), bankAccountId: acc('1102') });
    expect((await mine())!.payable).toBe(2_125_00);
    const rest = await prepare([{ id, amount: 2_125_00 }]);
    await decide(rest.id);
    await send(`payments/${rest.id}/paid`, { date: plus(0) });
    expect(await mine()).toBeUndefined();
    // Undoing the first payment owes it again.
    await send(`entries/${paid.entryId}/reverse`, { date: plus(0), reason: 'Mistake' });
    expect((await mine())!.payable).toBe(1_000_00);
    expect(await extra()).toBe(before);
    expect(await pgError(sql`update team_payouts set amount = 1`)).toContain('FIN_PAYMENT_STATE');
    await (await as('youssef')).get('/api/finance/team/owed').expect(403);
    await (await as('gm')).get('/api/finance/team/owed').expect(200);
  });

  it('carry VAT once the accountant enters a rate, and none before', async () => {
    const tax = async (b: object, status = 201, who = 'finance') => (await (await as(who)).post('/api/finance/taxes').send({ kind: 'VAT', reason: 'Our accountant confirmed it', ...b }).expect(status)).body;
    const vatOwed = async () => -Number((await db.execute(sql`select coalesce(sum(debit - credit), 0) as n from finance_month_totals where account_id = ${acc('2201')}`)).rows[0].n);
    const gap = async () => {
      const s: CommissionSummary = await read('commissions/summary');
      return s.books - s.owed;
    };
    const was = await gap();
    expect((await read('taxes')).now).toMatchObject({ VAT: null, DEVELOPER_HOLDS: null });
    const x = await earned();
    let [p] = (await commission(x.id)).parts;
    expect(p).toMatchObject({ amount: 12_500_00, vat: 0, vatMissing: 0, vatEntryId: null, left: 12_500_00 });
    expect((await send(`commissions/parts/${p.id}/vat`, { date: plus(0) }, 409)).code).toBe('VAT_STATE');

    await tax({ percent: 1400, startsOn: plus(0) }, 403, 'gm');
    // A rate that starts tomorrow changes nothing today. One from today finds the part that has none.
    await tax({ percent: 2000, startsOn: plus(1) });
    expect((await commission(x.id)).parts[0].vatMissing).toBe(0);
    expect((await tax({ percent: 1400, startsOn: plus(0) })).now.VAT).toEqual({ percent: 1400, startsOn: plus(0) });
    expect((await commission(x.id)).parts[0].vatMissing).toBe(1_750_00);
    expect((await read('commissions?view=VAT&limit=100')).items.map((r: CommissionRow) => r.dealId)).toContain(x.id);
    [p] = (await send(`commissions/parts/${p.id}/vat`, { date: plus(0) })).parts;
    expect(p).toMatchObject({ amount: 12_500_00, vat: 1_750_00, vatMissing: 0, left: 14_250_00 });
    expect(await gap()).toBe(was);

    // Now it is recorded together with the commission, and the developer pays both, less what they hold back.
    const before = await vatOwed();
    const y = await earned();
    const [q] = (await commission(y.id)).parts;
    expect(q).toMatchObject({ vat: 1_750_00, left: 14_250_00 });
    expect((await vatOwed()) - before).toBe(1_750_00);
    const receive = (amount: number, status = 201) => send('commissions/receipts', { payer: 'Dev', date: plus(0), withheld: 625_00, accountId: acc('1101'), parts: [{ id: q.id, amount }] }, status);
    expect((await receive(14_250_01, 409)).code).toBe('COMMISSION_OVER');
    await receive(14_250_00);
    expect((await commission(y.id)).parts[0]).toMatchObject({ state: 'RECEIVED', left: 0 });
    expect((await send(`entries/${q.vatEntryId}/reverse`, { date: plus(0), reason: 'Mistake' }, 409)).code).toBe('COMMISSION_PAID');
    expect(await gap()).toBe(was);
    const month = await read(`taxes/month?month=${plus(0).slice(0, 7)}`);
    expect(month.lists.charged.filter((l: { entryId: string }) => [p.vatEntryId, q.vatEntryId].includes(l.entryId))).toHaveLength(2);
    expect(month.lists.charged.every((l: { party: string | null; amount: number }) => l.party && l.amount === 1_750_00)).toBe(true);
    expect(month.totals.charged).toBe(month.balances.vatToPay);
    expect(month.lists.withheld).toContainEqual(expect.objectContaining({ amount: 625_00, party: expect.any(String) }));

    // Undone in order: the VAT first, then the commission.
    if (p.share) await send(`entries/${p.share.entryId}/reverse`, { date: plus(0), reason: 'Mistake' });
    expect((await send(`entries/${p.entryId}/reverse`, { date: plus(0), reason: 'Mistake' }, 409)).code).toBe('COMMISSION_VAT');
    await send(`entries/${p.vatEntryId}/reverse`, { date: plus(0), reason: 'Mistake' });
    await send(`entries/${p.entryId}/reverse`, { date: plus(0), reason: 'Mistake' });
    expect(await gap()).toBe(was);
    expect(await pgError(sql`update tax_rates set percent = 1`)).toContain('append-only');
    await tax({ percent: 0, startsOn: plus(0) });
    const z = await earned();
    expect((await commission(z.id)).parts[0]).toMatchObject({ vat: 0, vatMissing: 0 });
    await (await as('youssef')).get('/api/finance/taxes').expect(403);
  });

  it('are seen by the CEO and the GM, and never by sales', async () => {
    for (const who of ['ceo', 'gm']) {
      await (await as(who)).get('/api/finance/commissions/summary').expect(200);
      await (await as(who)).put('/api/finance/commissions/terms').send({ developerId: dev, projectId: null, rate: 1, parts: [{ clientPercent: 0, share: 10_000, days: 0 }] }).expect(403);
    }
    for (const who of ['youssef', 'ops']) await (await as(who)).get('/api/finance/commissions/summary').expect(403);
  });
});

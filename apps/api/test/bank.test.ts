import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { sql } from 'drizzle-orm';
import { addMonths, monthEnd, type AccountItem, type BankDetail, type MonthSummary, type NotificationItem } from '@nova/shared';
import { resetInfra } from './setup';
import { createApp } from '../src/main';
import { seedDemo } from '../src/seed';
import { MonthlyAlerts } from '../src/finance/summary.service';
import { DB } from '../src/common/tokens';
import type { Db } from '../src/database/db';

let app: INestApplication;
let db: Db;
let password = '';
const agents: Record<string, ReturnType<typeof request.agent>> = {};
const users: Record<string, string> = {};

async function as(who: string) {
  if (!agents[who]) {
    const ag = request.agent(app.getHttpServer());
    await ag.post('/api/auth/login').send({ email: `${who}@nova.test`, password }).expect(200);
    agents[who] = ag;
  }
  return agents[who];
}
const cairo = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
const today = cairo(new Date());
const startMonth = addMonths(today.slice(0, 7), -2);

let accounts: AccountItem[] = [];
const id = (code: string) => accounts.find((a) => a.code === code)!.id;
const fin = () => as('finance');
const last = addMonths(today.slice(0, 7), -1);
const d = (n: number) => `${last}-${String(n).padStart(2, '0')}`;
const line = (code: string, amount: number) => ({ accountId: id(code), amount });
async function book(date: string, lines: Array<[string, number]>, memo = 'Entry', opening = false): Promise<string> {
  const e = (await (await fin()).post('/api/finance/entries').send({ date, memo, opening, lines: lines.map(([c, n]) => line(c, n)) }).expect(201)).body.id;
  await (await fin()).post(`/api/finance/entries/${e}/post`).expect(201);
  return e;
}
async function paid(amount: number, date: string, reference: string, who = 'ceo') {
  const p = (await (await fin()).post('/api/finance/payments').send({ payee: 'City Tower', memo: 'Rent', moneyAccountId: id('1102'), alreadyPaid: true, lines: [{ accountId: id('5401'), amount }] }).expect(201)).body.id;
  await (await as(who)).post('/api/finance/payments/decide').send({ items: [{ id: p, version: 1 }], decision: 'APPROVED' }).expect(201);
  await (await fin()).post(`/api/finance/payments/${p}/paid`).send({ date, reference }).expect(201);
}
const bank = () => `/api/finance/bank/${id('1102')}`;
const get = async (month = last): Promise<BankDetail> => (await (await fin()).get(`${bank()}?month=${month}`).expect(200)).body;
const post = async (what: string, b: object, status = 201) => (await (await fin()).post(`${bank()}/${what}`).send(b).expect(status)).body;
const send = (rows: Array<[string, string, number]>, status = 201) => post('lines', { rows: rows.map(([date, description, amount]) => ({ date, description, amount })) }, status);
const closing = async (n: number, status = 200, month = last) => (await (await fin()).put(`${bank()}/closing`).send({ month, closing: n }).expect(status)).body;
const alerts = async (who: string, type: string): Promise<NotificationItem[]> => (await (await as(who)).get(`/api/notifications?type=${type}`).expect(200)).body.items;

beforeAll(async () => {
  await resetInfra();
  app = await createApp();
  await app.init();
  db = app.get(DB);
  password = ((await seedDemo(db, 'pay-password-123')) as { password: string }).password;
  for (const r of (await db.execute(sql`select id, email from users`)).rows) users[(r.email as string).split('@')[0]] = r.id as string;
  await (await fin()).put('/api/finance/books').send({ startMonth }).expect(200);
  accounts = (await (await fin()).get('/api/finance/accounts').expect(200)).body;
  await (await as('ceo')).put('/api/finance/approver').send({ userId: users.ceo }).expect(200);
  await book(today, [['1102', 100_000_00], ['1101', 5_000_00], ['3101', -105_000_00]], 'Opening', true);
  await book(d(3), [['1102', 40_000_00], ['1201', -40_000_00]], 'Commission');
  await paid(25_000_00, d(5), 'TRX-900');
  await paid(1_000_00, d(10), 'TRX-901');
  await paid(1_000_00, d(10), 'TRX-902');
});
afterAll(async () => {
  await app?.close();
});

describe('matching the bank', () => {
  it('pairs what is clearly the same, and leaves the rest to the accountant', async () => {
    expect(await get()).toMatchObject({ books: 113_000_00, closing: null, gap: null, booksOnly: { count: 4 }, bankOnly: { count: 0 } });
    expect(await send([[d(4), 'Transfer in Emaar', 40_000_00], [d(5), 'Out TRX-900', -25_000_00], [d(12), 'fee trx-902 city', -1_000_00], [d(20), 'Account fees', -150_00]])).toEqual({ added: 4, skipped: 0, matched: 3 });
    const b = await get();
    expect(b.booksOnlyLines).toMatchObject([{ amount: -1_000_00, date: d(10), description: 'TRX-901' }]);
    expect(b.bankOnlyLines).toMatchObject([{ amount: -150_00, description: 'Account fees' }]);
    expect(b.matches).toHaveLength(3);
    // The same file again adds nothing; a longer one adds only what is new.
    expect(await send([[d(5), 'Out TRX-900', -25_000_00], [d(20), 'account fees', -150_00], [d(20), 'Account fees', -150_00]])).toEqual({ added: 1, skipped: 2, matched: 0 });
    const extra = (await get()).bankOnlyLines[1].id;
    await (await fin()).delete(`/api/finance/bank/lines/${extra}`).expect(200);
    expect((await send([[`${addMonths(startMonth, -1)}-01`, 'Too early', 5]], 409)).code).toBe('BEFORE_START');
  });

  it('agrees when the lines explain the difference, and says when they do not', async () => {
    expect(await closing(113_850_00 - 1)).toMatchObject({ gap: -1 });
    expect((await post('finish', { month: last }, 409)).code).toBe('BANK_GAP');
    expect(await closing(113_850_00)).toMatchObject({ gap: 0 });
  });

  it('can be matched and unmatched by hand, only when both sides are equal', async () => {
    const b = await get();
    expect((await post('match', { bankIds: [b.bankOnlyLines[0].id], lineIds: [b.booksOnlyLines[0].id] }, 409)).code).toBe('BANK_SUM');
    const m = b.matches.find((x) => x.bank[0].amount === 40_000_00)!;
    await (await fin()).post(`/api/finance/bank/matches/${m.id}/undo`).expect(201);
    expect(await get()).toMatchObject({ gap: 0, booksOnly: { count: 2 }, bankOnly: { count: 2 } });
    await post('match', { bankIds: [m.bank[0].id], lineIds: [m.books[0].id] });
    expect((await post('match', { bankIds: [m.bank[0].id], lineIds: [m.books[0].id] }, 409)).code).toBe('BANK_CHANGED');
    // Taken back in the books: the two cancel out and leave the list.
    const e = await book(d(21), [['1102', 700_00], ['1101', -700_00]], 'Wrong');
    await (await fin()).post(`/api/finance/entries/${e}/reverse`).send({ date: d(22), reason: 'Mistake' }).expect(201);
    expect((await get()).booksOnly.count).toBe(3);
    await post('rematch', {});
    expect((await get()).booksOnly.count).toBe(1);
  });

  it('is kept once finished, and a later payment at the bank still settles what was open', async () => {
    expect((await post('finish', { month: today.slice(0, 7) }, 409)).code).toBe('MONTH_OPEN');
    expect(await post('finish', { month: last })).toMatchObject({ done: { byName: 'Laila Hamed' } });
    expect((await closing(1, 409)).code).toBe('BANK_DONE');
    expect((await send([[d(21), 'Late line', 5]], 409)).code).toBe('BANK_DONE');
    const b = await get();
    expect((await (await fin()).post(`/api/finance/bank/matches/${b.matches[0].id}/undo`).expect(409)).body.code).toBe('BANK_DONE');
    expect((await post('seen', { lineIds: [b.booksOnlyLines[0].id] }, 409)).code).toBe('BANK_DONE');
    const first = `${today.slice(0, 7)}-01`;
    const late = await send([[first, 'City tower TRX-901', -1_000_00]]);
    expect(late.added).toBe(1);
    const open = (await get(today.slice(0, 7))).bankOnlyLines.find((x) => x.date === first);
    if (open) await post('match', { bankIds: [open.id], lineIds: [b.booksOnlyLines[0].id] });
    expect(await get()).toMatchObject({ gap: 0, booksOnlyLines: [{ settledOn: first }] });
    expect((await get(today.slice(0, 7))).booksOnly.count).toBe(0);
    expect(await post('reopen', { month: last })).toMatchObject({ done: null });
  });

  it('counts a cash box instead', async () => {
    const box = `/api/finance/bank/${id('1101')}`;
    const r = (await (await fin()).put(`${box}/closing`).send({ month: last, closing: 4_900_00 }).expect(200)).body;
    expect(r).toMatchObject({ cashBox: true, books: 5_000_00, gap: -100_00, booksOnly: { count: 0 } });
    expect((await (await fin()).post(`${box}/finish`).send({ month: last }).expect(201)).body.done).toBeTruthy();
    expect((await (await fin()).post(`${box}/lines`).send({ rows: [{ date: d(1), description: 'x', amount: 1 }] }).expect(409)).body.code).toBe('PAYMENT_ACCOUNT');
  });
});

describe('the monthly summary', () => {
  it('shows what moved and everything unusual', async () => {
    const parent = accounts.find((a) => a.code === '11')!.id;
    await (await fin()).post('/api/finance/accounts').send({ parentId: parent, nameEn: 'Second bank', nameAr: 'بنك آخر', isLeaf: true }).expect(201);
    const s = async (who: string, month = last): Promise<MonthSummary> => (await (await as(who)).get(`/api/finance/summary?month=${month}`).expect(200)).body;
    const r = await s('ceo');
    // The transfer that was undone, and moves between Nova's own accounts, are not money in or out.
    expect(r).toMatchObject({ moneyIn: 40_000_00, moneyOut: 27_000_00, balance: 118_000_00, reversals: [{ memo: 'Mistake' }], bounced: [] });
    expect(r.banks.find((b) => b.account.code === '1102')).toMatchObject({ gap: 0, bankOnlyLines: [{ description: 'Account fees' }] });
    expect((await s('gm', today.slice(0, 7))).newAccounts).toMatchObject([{ nameEn: 'Second bank' }]);
    await (await as('youssef')).get(`/api/finance/summary?month=${last}`).expect(403);
  });

  it('lists what a stand-in approved', async () => {
    await (await as('ceo')).post('/api/finance/approver/handover').send({ toUserId: users.gm, from: today, until: today }).expect(201);
    await paid(500_00, today, 'TRX-950', 'gm');
    const r: MonthSummary = (await (await as('ceo')).get(`/api/finance/summary?month=${today.slice(0, 7)}`).expect(200)).body;
    expect(r.standIns).toMatchObject([{ amount: 500_00, payee: 'City Tower' }]);
  });

  it('goes out once, on the 1st at 10:00', async () => {
    const run = (at: string) => app.get(MonthlyAlerts).sweep(new Date(at));
    const next = addMonths(today.slice(0, 7), 1);
    await run(`${today}T23:00:00Z`.replace(today, `${monthEnd(today.slice(0, 7))}`));
    await run(`${next}-01T05:00:00Z`);
    expect(await alerts('ceo', 'MONTH_SUMMARY')).toHaveLength(0);
    await Promise.all([run(`${next}-01T09:00:00Z`), run(`${next}-01T09:00:00Z`)]);
    await run(`${next}-02T09:00:00Z`);
    expect(await alerts('ceo', 'MONTH_SUMMARY')).toMatchObject([{ data: { month: today.slice(0, 7) } }]);
    expect(await alerts('finance', 'BANK_CHECK')).toHaveLength(1);
    expect(await alerts('gm', 'MONTH_SUMMARY')).toHaveLength(0);
  });
});

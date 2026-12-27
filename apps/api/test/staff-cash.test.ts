import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { sql } from 'drizzle-orm';
import { addMonths, type AccountItem, type NotificationItem, type StaffCashDetail, type StaffCashItem, type StaffCashSummary } from '@nova/shared';
import { resetInfra } from './setup';
import { createApp } from '../src/main';
import { seedDemo } from '../src/seed';
import { DB } from '../src/common/tokens';
import type { Db } from '../src/database/db';
import { StaffCashReminders } from '../src/finance/staff-cash.service';

let app: INestApplication;
let db: Db;
let password = '';
const agents: Record<string, ReturnType<typeof request.agent>> = {};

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
const plus = (n: number) => new Date(Date.parse(today) + n * 86_400_000).toISOString().slice(0, 10);

let accounts: AccountItem[] = [];
const people: Record<string, string> = {};
const id = (code: string) => accounts.find((a) => a.code === code)!.id;
async function send(path: string, b: object, status = 201) {
  return (await (await as('finance')).post(`/api/finance/${path}`).send(b).expect(status)).body;
}
const read = async (path: string) => (await (await as('finance')).get(`/api/finance/${path}`).expect(200)).body;
const one = async (p: string): Promise<StaffCashDetail> => read(`staff-cash/${p}`);
const prepare = (extra: object = {}, status = 201) =>
  send('payments', { payee: 'Karim', memo: 'Exhibition stand', moneyAccountId: id('1101'), alreadyPaid: false, lines: [], ...extra, staff: 'staff' in extra && !extra.staff ? null : { amount: 5_000_00, settleBy: plus(7), employeeId: people.Karim, ...(extra as { staff?: object }).staff } }, status);
async function approve(p: string) {
  const { version } = await read(`payments/${p}`);
  await (await as('ceo')).post('/api/finance/payments/decide').send({ items: [{ id: p, version }], decision: 'APPROVED' }).expect(201);
}
/** Prepared, approved and handed over. */
async function give(extra: object = {}): Promise<string> {
  const p = (await prepare(extra)).id;
  await approve(p);
  await send(`payments/${p}/paid`, { date: today });
  return p;
}
const settle = (p: string, spent: number, back = 0, status = 201, extra: object = {}) =>
  send(`staff-cash/${p}/settle`, { date: today, lines: spent ? [{ accountId: id('5204'), amount: spent }] : [], returned: back ? { amount: back, accountId: id('1101') } : null, ...extra }, status);
const balance = async (code: string) => {
  const r = await db.execute(sql`select coalesce(sum(debit - credit), 0) as n from finance_month_totals where account_id = ${id(code)}`);
  return Number(r.rows[0].n);
};
/** The people and the tree say the same. */
async function agree(): Promise<StaffCashSummary> {
  const s: StaffCashSummary = await read('staff-cash/summary');
  expect(s.left).toBe(s.books);
  return s;
}
const pgError = (q: ReturnType<typeof sql>) => db.execute(q).then(() => 'accepted', (e) => (e.cause ?? e).message as string);

beforeAll(async () => {
  await resetInfra();
  app = await createApp();
  await app.init();
  db = app.get(DB);
  password = ((await seedDemo(db, 'pay-password-123')) as { password: string }).password;
  await (await as('finance')).put('/api/finance/books').send({ startMonth: addMonths(today.slice(0, 7), -2) }).expect(200);
  accounts = await read('accounts');
  for (const r of (await db.execute(sql`select id, name from employees`)).rows) people[(r.name as string).split(' ')[0]] = r.id as string;
  const ceo = (await db.execute(sql`select id from users where email = 'ceo@nova.test'`)).rows[0].id;
  await (await as('ceo')).put('/api/finance/approver').send({ userId: ceo }).expect(200);
  const e = await send('entries', { date: today, memo: 'Opening', opening: true, lines: [{ accountId: id('1101'), amount: 100_000_00 }, { accountId: id('1102'), amount: 100_000_00 }, { accountId: id('3101'), amount: -200_000_00 }] });
  await send(`entries/${e.id}/post`, {});
});
afterAll(async () => {
  await app.close();
});

describe('staff cash', () => {
  it('needs the CEO first, and is held by the person, not spent', async () => {
    const p = (await prepare()).id;
    await send(`payments/${p}/paid`, { date: today }, 409);
    expect(await read('staff-cash')).toEqual([]);
    await approve(p);
    await send(`payments/${p}/paid`, { date: today });
    const spent = await balance('5204');
    const [s]: StaffCashItem[] = await read('staff-cash');
    expect(s).toMatchObject({ paymentId: p, name: 'Karim Adel', amount: 5_000_00, left: 5_000_00, settleBy: plus(7), late: false });
    expect(await balance('1206')).toBe(5_000_00);
    expect(await balance('1101')).toBe(95_000_00);

    // Receipts for 4,200 and 800 back, with no second approval.
    const done: StaffCashDetail = await settle(p, 4_200_00, 800_00);
    expect(done).toMatchObject({ left: 0, settlements: [{ spent: 4_200_00, returned: 800_00, undone: false }] });
    expect(await balance('1206')).toBe(0);
    expect((await balance('5204')) - spent).toBe(4_200_00);
    expect(await balance('1101')).toBe(95_800_00);
    expect(await read('staff-cash')).toEqual([]);
    expect(await read('staff-cash?all=true&q=kar')).toHaveLength(1);
    await agree();
  });

  it('settles in parts, never more than what is left', async () => {
    const p = await give();
    expect((await settle(p, 2_000_00)).left).toBe(3_000_00);
    expect((await settle(p, 3_000_01, 0, 409)).code).toBe('STAFF_CASH_OVER');
    const both = await Promise.all([1, 2].map(async () => (await as('finance')).post(`/api/finance/staff-cash/${p}/settle`).send({ date: today, lines: [{ accountId: id('5204'), amount: 2_000_00 }] })));
    expect(both.map((r) => r.status).sort()).toEqual([201, 409]);
    expect((await agree()).left).toBe(1_000_00);

    // Undoing one puts the cash back with the person.
    const { settlements } = await one(p);
    await send(`entries/${settlements[0].entry.id}/reverse`, { date: today, reason: 'Wrong receipt' });
    expect(await one(p)).toMatchObject({ left: 3_000_00, settlements: [{ undone: true }, { undone: false }] });
    await settle(p, 0, 3_000_00);
    expect((await agree()).open).toBe(0);
  });

  it('comes back whole only before any of it is settled', async () => {
    const p = await give();
    const paid = await read(`payments/${p}`);
    await settle(p, 1_000_00);
    expect((await send(`entries/${paid.entry.id}/reverse`, { date: today, reason: 'Not needed' }, 409)).code).toBe('STAFF_CASH_SETTLED');
    await send(`entries/${(await one(p)).settlements[0].entry.id}/reverse`, { date: today, reason: 'Wrong receipt' });
    await send(`entries/${paid.entry.id}/reverse`, { date: today, reason: 'Not needed' });
    await (await as('finance')).get(`/api/finance/staff-cash/${p}`).expect(404);
    await agree();
  });

  it('can be handed over by cheque, and a bounced one leaves nothing to settle', async () => {
    const p = await give({ moneyAccountId: id('1102'), chequeNumber: '501', dueDate: today });
    expect((await one(p)).left).toBe(5_000_00);
    const { cheque } = await read(`payments/${p}`);
    await send(`cheques/${cheque.chequeId}/bounce`, { date: today, reason: 'Signature' });
    await (await as('finance')).get(`/api/finance/staff-cash/${p}`).expect(404);
    await agree();
  });

  it('checks what it is settled with', async () => {
    const p = await give();
    const line = (code: string) => ({ lines: [{ accountId: id(code), amount: 100_00 }] });
    expect((await settle(p, 0, 0, 409)).code).toBe('LINES');
    expect((await settle(p, 0, 0, 409, line('1102'))).code).toBe('PAYMENT_LINES');
    expect((await settle(p, 0, 0, 409, line('2101'))).code).toBe('PAYMENT_LINES');
    expect((await settle(p, 0, 0, 409, { returned: { amount: 100, accountId: id('5204') } })).code).toBe('PAYMENT_ACCOUNT');
    expect((await settle(p, 100_00, 0, 409, { date: plus(-1) })).code).toBe('STAFF_CASH_DATE');
    expect((await settle(p, 100_00, 0, 409, { date: plus(1) })).code).toBe('PAID_FUTURE');
    // An ordinary payment can't put money there with nobody to ask for it.
    expect((await prepare({ staff: null, lines: [{ accountId: id('1206'), amount: 100_00 }] }, 409)).code).toBe('STAFF_ACCOUNT');
    expect(await pgError(sql`update finance_staff_cash set left_over = 0 where payment_id = ${p}`)).toContain('FIN_STAFF_ACCOUNT');
    expect(await pgError(sql`delete from finance_staff_cash where payment_id = ${p}`)).toContain('FIN_STAFF_ACCOUNT');
    await settle(p, 5_000_00);
  });

  it('is seen by the CEO and the GM, and settled only by the accountant', async () => {
    const p = await give();
    for (const who of ['ceo', 'gm']) {
      await (await as(who)).get(`/api/finance/staff-cash/${p}`).expect(200);
      await (await as(who)).post(`/api/finance/staff-cash/${p}/settle`).send({ date: today, lines: [{ accountId: id('5204'), amount: 1 }] }).expect(403);
      await (await as(who)).post(`/api/finance/staff-cash/${p}/remind`).send({ at: `${plus(3)}T08:00:00Z`, reason: 'Later' }).expect(403);
    }
    await (await as('youssef')).get('/api/finance/staff-cash').expect(403);
    const month = await (await as('ceo')).get(`/api/finance/summary?month=${today.slice(0, 7)}`).expect(200);
    expect(month.body.staffCash).toMatchObject({ open: 1, left: 5_000_00 });
    await settle(p, 5_000_00);
  });

  it('rings on the agreed day, every morning after, and later when asked', async () => {
    const p = await give({ staff: { amount: 1_000_00, settleBy: plus(2) } });
    const sweep = (at: string) => app.get(StaffCashReminders).sweep(new Date(at));
    const rung = async () => ((await (await as('finance')).get('/api/notifications?limit=50').expect(200)).body.items as NotificationItem[]).filter((n) => n.type === 'STAFF_CASH_DUE').length;
    await sweep(`${plus(1)}T12:00:00Z`);
    expect(await rung()).toBe(0);
    await Promise.all([sweep(`${plus(2)}T12:00:00Z`), sweep(`${plus(2)}T12:00:00Z`)]);
    await sweep(`${plus(2)}T15:00:00Z`);
    expect(await rung()).toBe(1);
    await sweep(`${plus(3)}T12:00:00Z`);
    expect(await rung()).toBe(2);
    await send(`staff-cash/${p}/remind`, { at: `${plus(6)}T12:00:00Z`, reason: 'Back from Sokhna then' });
    await sweep(`${plus(5)}T12:00:00Z`);
    expect(await rung()).toBe(2);
    await sweep(`${plus(6)}T12:01:00Z`);
    expect(await rung()).toBe(3);
    await settle(p, 1_000_00);
    await sweep(`${plus(9)}T12:00:00Z`);
    expect(await rung()).toBe(3);
  });
});

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { sql } from 'drizzle-orm';
import { addMonths, type AccountItem, type NotificationItem, type ChequeDetail, type PaymentDetail } from '@nova/shared';
import { resetInfra } from './setup';
import { createApp } from '../src/main';
import { seedDemo } from '../src/seed';
import { ChequeReminders } from '../src/finance/cheque-reminders.service';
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
const plus = (n: number) => new Date(Date.parse(today) + n * 86_400_000).toISOString().slice(0, 10);
const startMonth = addMonths(today.slice(0, 7), -2);

let accounts: AccountItem[] = [];
const id = (code: string) => accounts.find((a) => a.code === code)!.id;
const fin = () => as('finance');
const balance = async (code: string) => ((await (await fin()).get('/api/finance/accounts').expect(200)).body as AccountItem[]).find((a) => a.code === code)!.balance;
const get = async (c: string): Promise<ChequeDetail> => (await (await fin()).get(`/api/finance/cheques/${c}`).expect(200)).body;
async function receive(extra: object = {}, status = 201) {
  const b = { direction: 'IN', opening: false, number: '1001', bank: 'CIB', party: 'Emaar Misr', amount: 50_000_00, dueDate: today, date: plus(-3), fromAccountId: id('1201'), ...extra };
  return (await (await fin()).post('/api/finance/cheques').send(b).expect(status)).body;
}
const act = async (c: string, what: string, b: object, status = 201) => (await (await fin()).post(`/api/finance/cheques/${c}/${what}`).send(b).expect(status)).body;
const clear = (c: string, status = 201, b: object = {}) => act(c, 'clear', { date: today, bankAccountId: id('1102'), ...b }, status);
const bounce = (c: string, status = 201) => act(c, 'bounce', { date: today, reason: 'No funds' }, status);
async function pay(extra: object, status = 201) {
  const b = { payee: 'City Tower', memo: 'Office rent', moneyAccountId: id('1102'), alreadyPaid: false, lines: [{ accountId: id('2101'), amount: 30_000_00 }], ...extra };
  return (await (await fin()).post('/api/finance/payments').send(b).expect(status)).body;
}
const payment = async (p: string): Promise<PaymentDetail> => (await (await fin()).get(`/api/finance/payments/${p}`).expect(200)).body;
async function approve(p: string) {
  await (await as('ceo')).post('/api/finance/payments/decide').send({ items: [{ id: p, version: (await payment(p)).version }], decision: 'APPROVED' }).expect(201);
}
const hand = async (p: string, status = 201) => (await (await fin()).post(`/api/finance/payments/${p}/paid`).send({ date: today }).expect(status)).body;
/** The accounts hold exactly the cheques that wait. */
async function agree() {
  const r = await db.execute(sql`select direction, coalesce(sum(amount) filter (where status = 'WAITING'), 0)::bigint as n from finance_cheques group by direction`);
  const n = (d: string) => Number(r.rows.find((x) => x.direction === d)?.n ?? 0);
  expect(await balance('1205')).toBe(n('IN'));
  expect(await balance('2105')).toBe(0 - n('OUT') || 0);
}
const alerts = async (type: string): Promise<NotificationItem[]> => (await (await fin()).get(`/api/notifications?type=${type}`).expect(200)).body.items;
const pgError = (q: ReturnType<typeof sql>) => db.execute(q).then(() => 'accepted', (e) => (e.cause ?? e).message as string);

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
  const line = (code: string, amount: number) => ({ accountId: id(code), amount });
  const e = (await (await fin()).post('/api/finance/entries').send({ date: today, memo: 'Opening', opening: true, lines: [line('1102', 500_000_00), line('1205', 10_000_00), line('2105', -8_000_00), line('3101', -502_000_00)] }).expect(201)).body;
  await (await fin()).post(`/api/finance/entries/${e.id}/post`).expect(201);
});
afterAll(async () => {
  await app?.close();
});

describe('cheques from before the books', () => {
  it('are counted by the opening balances, never above them', async () => {
    const old = { opening: true, date: null, number: '77', amount: 10_000_00 };
    expect((await receive({ ...old, amount: 10_000_01 }, 409)).code).toBe('CHEQUE_OPENING');
    const c = (await receive(old)).id;
    expect((await receive({ ...old, number: '78', amount: 1 }, 409)).code).toBe('CHEQUE_OPENING');
    const out = { ...old, direction: 'OUT', bank: '', amount: 8_000_00, fromAccountId: id('2101'), bankAccountId: id('1102') };
    // A cheque Nova gives now is a payment, so it can't slip in here without the CEO.
    expect((await receive({ ...out, opening: false }, 409)).code).toBe('NEEDS_APPROVAL');
    const wrong = (await receive({ ...out, number: '4' })).id;
    expect(await act(wrong, 'undo', { reason: 'Wrong number' })).toMatchObject({ status: 'CANCELLED' });
    const o = (await receive(out)).id;
    await agree();
    expect(await clear(c)).toMatchObject({ status: 'CLEARED', steps: [{ step: 'CLEAR' }] });
    await clear(o);
    await agree();
    expect(await balance('1102')).toBe(502_000_00);
  });
});

describe('a cheque Nova receives', () => {
  it('is money in the bank only once it clears', async () => {
    const bank = await balance('1102');
    const c = (await receive()).id;
    expect(await get(c)).toMatchObject({ status: 'WAITING', due: true, canUndo: true, steps: [{ step: 'TAKE' }], fromAccount: { code: '1201' } });
    expect(await balance('1201')).toBe(-50_000_00);
    expect((await receive({ party: 'emaar misr' }, 409)).code).toBe('CHEQUE_TAKEN');
    expect((await clear(c, 409, { bankAccountId: null })).code).toBe('CHEQUE_ACCOUNT');
    expect((await clear(c, 409, { bankAccountId: id('5401') })).code).toBe('CHEQUE_ACCOUNT');
    expect((await clear(c, 409, { date: plus(1) })).code).toBe('PAID_FUTURE');
    expect((await clear(c, 409, { date: plus(-4) })).code).toBe('CHEQUE_DATE');
    await agree();
    const done = await clear(c);
    expect(done).toMatchObject({ status: 'CLEARED', bankAccount: { code: '1102' }, canUndo: true });
    expect(await balance('1102')).toBe(bank + 50_000_00);
    expect((await clear(c, 409)).code).toBe('CHEQUE_STATE');
    // Its entries are undone from the cheque, never on their own.
    const last = done.steps.at(-1).entryId;
    expect((await (await fin()).post(`/api/finance/entries/${last}/reverse`).send({ date: today, reason: 'Mistake' }).expect(409)).body.code).toBe('NEEDS_CHEQUE');
    expect(await act(c, 'undo', { reason: 'Wrong cheque' })).toMatchObject({ status: 'WAITING', canUndo: false });
    expect(await balance('1102')).toBe(bank);
    expect(await bounce(c)).toMatchObject({ status: 'BOUNCED', canUndo: true });
    expect(await balance('1201')).toBe(0);
    await agree();
    // Put in the bank again.
    expect(await act(c, 'undo', { reason: 'Presented again' })).toMatchObject({ status: 'WAITING' });
    await clear(c);
    await agree();
  });

  it('can be taken out if it was entered by mistake', async () => {
    const c = (await receive({ number: '1002' })).id;
    expect(await act(c, 'undo', { reason: 'Typed twice' })).toMatchObject({ status: 'CANCELLED', canUndo: false });
    await receive({ number: '1002' });
    await agree();
  });
});

describe('a cheque Nova gives', () => {
  it('is approved once, before it is handed over, and needs nothing more to clear', async () => {
    const bank = await balance('1102');
    expect((await pay({ chequeNumber: '501' }, 409)).code).toBe('CHEQUE_DETAILS');
    const p = (await pay({ chequeNumber: '501', dueDate: plus(5) })).id;
    expect(await payment(p)).toMatchObject({ moneyAccount: { code: '2105' }, cheque: { number: '501', bankAccount: { code: '1102' }, chequeId: null } });
    expect((await pay({ chequeNumber: '501', dueDate: plus(5) }, 409)).code).toBe('CHEQUE_TAKEN');
    expect((await hand(p, 409)).code).toBe('PAYMENT_STATE');
    await approve(p);
    await hand(p);
    const c = (await payment(p)).cheque!.chequeId!;
    expect(await get(c)).toMatchObject({ direction: 'OUT', status: 'WAITING', party: 'City Tower', dueDate: plus(5), amount: 30_000_00, steps: [{ step: 'GIVE' }], canUndo: false });
    expect(await balance('1102')).toBe(bank);
    await agree();
    expect((await pay({ chequeNumber: '501', dueDate: plus(5) }, 409)).code).toBe('CHEQUE_TAKEN');
    await clear(c, 201, { bankAccountId: null });
    expect(await balance('1102')).toBe(bank - 30_000_00);
    await agree();
  });

  it('owes the money again when it bounces, and a new one is a new payment', async () => {
    const owed = await balance('2101');
    const p = (await pay({ chequeNumber: '502', dueDate: today })).id;
    await approve(p);
    await hand(p);
    const c = (await payment(p)).cheque!.chequeId!;
    expect(await balance('2101')).toBe(owed + 30_000_00);
    expect(await bounce(c)).toMatchObject({ status: 'BOUNCED', canUndo: false });
    expect(await balance('2101')).toBe(owed);
    expect((await act(c, 'undo', { reason: 'Give it again' }, 409)).code).toBe('CHEQUE_STATE');
    await agree();
  });

  it('goes back for approval if its number, bank or date changes', async () => {
    const p = (await pay({ chequeNumber: '503', dueDate: today })).id;
    await approve(p);
    expect(await pgError(sql`update finance_payments set cheque_number = '999' where id = ${p}`)).toBe('FIN_PAYMENT_STATE');
    const b = { payee: 'City Tower', memo: 'Office rent', moneyAccountId: id('1102'), chequeNumber: '504', dueDate: today, alreadyPaid: false, lines: [{ accountId: id('2101'), amount: 30_000_00 }] };
    await (await fin()).put(`/api/finance/payments/${p}`).send(b).expect(200);
    expect(await payment(p)).toMatchObject({ status: 'PENDING', version: 2, cheque: { number: '504' } });
  });
});

describe('passing on a received cheque', () => {
  it('is money out, so it is approved, and a bounce brings both debts back', async () => {
    const c = (await receive({ number: '2001', amount: 30_000_00 })).id;
    const [owed, due] = [await balance('2101'), await balance('1201')];
    expect((await pay({ moneyAccountId: null, passChequeId: c, lines: [{ accountId: id('2101'), amount: 29_000_00 }] }, 409)).code).toBe('CHEQUE_AMOUNT');
    const p = (await pay({ moneyAccountId: null, passChequeId: c })).id;
    expect((await pay({ moneyAccountId: null, passChequeId: c }, 409)).code).toBe('CHEQUE_PASSING');
    await approve(p);
    await hand(p);
    expect(await get(c)).toMatchObject({ status: 'PASSED', payment: { id: p }, canUndo: false });
    expect(await balance('2101')).toBe(owed + 30_000_00);
    await agree();
    expect((await clear(c, 409)).code).toBe('CHEQUE_STATE');
    await bounce(c);
    expect([await balance('2101'), await balance('1201')]).toEqual([owed, due + 30_000_00]);
    await agree();
  });

  it('is refused if the cheque cleared in the meantime', async () => {
    const c = (await receive({ number: '2002', amount: 30_000_00 })).id;
    const p = (await pay({ moneyAccountId: null, passChequeId: c })).id;
    await approve(p);
    await clear(c);
    expect((await hand(p, 409)).code).toBe('CHEQUE_STATE');
  });
});

describe('the database', () => {
  it('moves a cheque only through an entry that matches it', async () => {
    const c = (await receive({ number: '3001' })).id;
    expect(await pgError(sql`update finance_cheques set status = 'CLEARED' where id = ${c}`)).toBe('FIN_CHEQUE_STATE');
    expect(await pgError(sql`update finance_cheques set amount = 1 where id = ${c}`)).toBe('FIN_CHEQUE_STATE');
    expect(await pgError(sql`delete from finance_cheques where id = ${c}`)).toBe('FIN_CHEQUE_STATE');
    expect(
      await pgError(sql`insert into finance_cheques (company_id, direction, status, number, bank, party, amount, due_date, hold_account_id, bank_account_id, since, created_by, payment_id)
        select company_id, 'OUT', 'WAITING', '9', 'x', 'x', 1, due_date, ${id('2105')}, ${id('1102')}, since, created_by, (select id from finance_payments limit 1) from finance_cheques where id = ${c}`),
    ).toBe('FIN_CHEQUE_STATE');
    // An entry that names a cheque but takes a different amount out of the bank.
    const forge = (step: string, amount: number) =>
      db.transaction(async (tx) => {
        const [co] = (await tx.execute(sql`select company_id, created_by from finance_cheques where id = ${c}`)).rows;
        await tx.execute(sql`update finance_cheques set bank_account_id = ${id('1102')} where id = ${c}`);
        const [e] = (await tx.execute(sql`insert into finance_entries (company_id, entry_date, memo, source, cheque_id, cheque_step, created_by) values (${co.company_id}, ${today}, 'x', 'CHEQUE', ${c}, ${step}, ${co.created_by}) returning id`)).rows;
        await tx.execute(sql`insert into finance_lines (company_id, entry_id, account_id, position, amount) values (${co.company_id}, ${e.id}, ${id('5401')}, 0, ${amount}), (${co.company_id}, ${e.id}, ${id('1102')}, 1, ${-amount})`);
        await tx.execute(sql`update finance_entries set status = 'POSTED', posted_by = created_by, posted_at = now() where id = ${e.id}`);
      }).then(() => 'accepted', (e) => (e.cause ?? e).message as string);
    expect(await forge('CLEAR', 50_000_00)).toBe('FIN_CHEQUE_AMOUNT');
    expect(await forge('GIVE', 50_000_00)).toBe('FIN_CHEQUE_STATE');
    await agree();
  });

  it('lets only the accountant write, and the GM look', async () => {
    const c = (await receive({ number: '3002' })).id;
    await (await as('gm')).get(`/api/finance/cheques/${c}`).expect(200);
    await (await as('gm')).post(`/api/finance/cheques/${c}/clear`).send({ date: today, bankAccountId: id('1102') }).expect(403);
    await (await as('youssef')).get('/api/finance/cheques').expect(403);
  });
});

describe('the list and the reminders', () => {
  it('shows what is due first, and rings each morning until it is handled', async () => {
    await db.execute(sql`update finance_cheques set last_sent_at = now() + interval '9 days' where status = 'WAITING'`);
    const c = (await receive({ number: '4001', dueDate: plus(2) })).id;
    const list = (await (await fin()).get('/api/finance/cheques?status=WAITING&direction=IN&limit=2').expect(200)).body;
    expect(list.items.length).toBe(2);
    expect(list.nextCursor).toBeTruthy();
    const { IN } = (await (await fin()).get('/api/finance/cheques/summary').expect(200)).body;
    expect(IN.waiting).toBe(IN.due + 1);

    const reminders = app.get(ChequeReminders);
    const at = (n: number, hour: number) => new Date(`${plus(n)}T${String(hour).padStart(2, '0')}:30:00Z`);
    await reminders.sweep(at(2, 5));
    expect(await alerts('CHEQUE_IN_DUE')).toHaveLength(0);
    await reminders.sweep(at(2, 9));
    await reminders.sweep(at(2, 10));
    const [n] = await alerts('CHEQUE_IN_DUE');
    expect(n).toMatchObject({ urgent: true, data: { chequeId: c, code: '4001', payee: 'Emaar Misr' } });
    await reminders.sweep(at(3, 9));
    expect(await alerts('CHEQUE_IN_DUE')).toHaveLength(2);
    // Asked to wait until a set time, then it comes back.
    await act(c, 'remind', { at: at(5, 12).toISOString(), reason: 'Bank holiday' });
    await reminders.sweep(at(4, 9));
    expect(await alerts('CHEQUE_IN_DUE')).toHaveLength(2);
    await reminders.sweep(at(5, 13));
    expect(await alerts('CHEQUE_IN_DUE')).toHaveLength(3);
    await clear(c);
    await reminders.sweep(at(6, 9));
    expect(await alerts('CHEQUE_IN_DUE')).toHaveLength(3);
  });
});

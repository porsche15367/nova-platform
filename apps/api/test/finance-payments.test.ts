import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { sql } from 'drizzle-orm';
import { addMonths, type AccountItem, type NotificationItem, type PaymentDetail } from '@nova/shared';
import { resetInfra } from './setup';
import { createApp } from '../src/main';
import { seedDemo } from '../src/seed';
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
const rent = (extra: object = {}) => ({ payee: 'City Tower', memo: 'Office rent', moneyAccountId: id('1102'), alreadyPaid: false, lines: [{ accountId: id('5401'), amount: 25_000_00 }], ...extra });
async function prepare(extra: object = {}): Promise<string> {
  return (await (await as('finance')).post('/api/finance/payments').send(rent(extra)).expect(201)).body.id;
}
const get = async (p: string): Promise<PaymentDetail> => (await (await as('finance')).get(`/api/finance/payments/${p}`).expect(200)).body;
async function decide(who: string, p: string, decision = 'APPROVED', status = 201, version?: number) {
  const v = version ?? (await get(p)).version;
  return (await (await as(who)).post('/api/finance/payments/decide').send({ items: [{ id: p, version: v }], decision, reason: decision === 'REJECTED' ? 'Too high' : undefined }).expect(status)).body;
}
const paid = async (p: string, date = today, status = 201) => (await (await as('finance')).post(`/api/finance/payments/${p}/paid`).send({ date, reference: 'TRX-1' }).expect(status)).body;
const alerts = async (who: string, type: string): Promise<NotificationItem[]> => (await (await as(who)).get(`/api/notifications?type=${type}`).expect(200)).body.items;
const pgError = (q: ReturnType<typeof sql>) => db.execute(q).then(() => 'accepted', (e) => (e.cause ?? e).message as string);

beforeAll(async () => {
  await resetInfra();
  app = await createApp();
  await app.init();
  db = app.get(DB);
  password = ((await seedDemo(db, 'pay-password-123')) as { password: string }).password;
  // A super admin holds the CEO role too, but is not the approver.
  await db.execute(sql`insert into users (name, email, password_hash, group_role) select 'Super Admin', 'admin@nova.test', password_hash, 'CEO' from users where email = 'ceo@nova.test'`);
  for (const r of (await db.execute(sql`select id, email from users`)).rows) users[(r.email as string).split('@')[0]] = r.id as string;
  const fin = await as('finance');
  await fin.put('/api/finance/books').send({ startMonth }).expect(200);
  accounts = (await fin.get('/api/finance/accounts').expect(200)).body;
});
afterAll(async () => {
  await app?.close();
});

describe('the approver', () => {
  it('is chosen once by a CEO, and then only that person can pass it on', async () => {
    const set = async (who: string, to: string, status: number) => (await (await as(who)).put('/api/finance/approver').send({ userId: users[to] }).expect(status)).body;
    expect((await (await as('ceo')).get('/api/finance/approver')).body).toMatchObject({ approver: null, canChoose: true, canApprove: false });
    expect((await set('gm', 'gm', 409)).code).toBe('NOT_APPROVER');
    expect((await set('finance', 'finance', 409)).code).toBe('NOT_APPROVER');
    expect((await set('ceo', 'finance', 409)).code).toBe('APPROVER_PERSON');
    expect((await set('ceo', 'youssef', 409)).code).toBe('APPROVER_PERSON');
    expect(await set('ceo', 'ceo', 200)).toMatchObject({ approver: { id: users.ceo }, canApprove: true, canHandOver: true });
    expect((await set('admin', 'admin', 409)).code).toBe('NOT_APPROVER');
    expect((await (await as('admin')).get('/api/finance/approver')).body).toMatchObject({ canApprove: false, canChoose: false, candidates: [] });
  });
});

describe('a payment', () => {
  it('goes from the accountant to the CEO and back, and only then into the books', async () => {
    const p = await prepare();
    expect(await get(p)).toMatchObject({ number: 1, status: 'PENDING', amount: 25_000_00, moneyAccount: { code: '1102' } });
    const [n] = await alerts('ceo', 'PAYMENT_TO_APPROVE');
    expect(n.data).toMatchObject({ paymentId: p, amount: 25_000_00, payee: 'City Tower' });
    expect((await paid(p, today, 409)).code).toBe('PAYMENT_STATE');
    for (const who of ['finance', 'gm', 'admin']) expect((await decide(who, p, 'APPROVED', 409)).code, who).toBe('NOT_APPROVER');
    await decide('ceo', p);
    expect((await alerts('finance', 'PAYMENT_APPROVED'))[0].data).toMatchObject({ paymentId: p });
    const e = await paid(p);
    const entry = (await (await as('finance')).get(`/api/finance/entries/${e.entryId}`).expect(200)).body;
    expect(entry).toMatchObject({ status: 'POSTED', source: 'PAYMENT', payment: { id: p, number: 1 }, date: today });
    expect(entry.lines.map((l: { accountCode: string; amount: number }) => [l.accountCode, l.amount])).toEqual([['5401', 25_000_00], ['1102', -25_000_00]]);
    expect(await get(p)).toMatchObject({ status: 'PAID', paidOn: today, reference: 'TRX-1', entry: { number: e.number }, decision: { byName: 'Hossam Galal', forName: null } });
    expect((await paid(p, today, 409)).code).toBe('PAYMENT_STATE');
    // Undoing it brings the money back in, so it needs no approval.
    await (await as('finance')).post(`/api/finance/entries/${e.entryId}/reverse`).send({ date: today, reason: 'Bank returned it' }).expect(201);
  });

  it('loses its approval when anything changes, and an approval of the old version is refused', async () => {
    const fin = await as('finance');
    const p = await prepare();
    await decide('ceo', p);
    await fin.put(`/api/finance/payments/${p}`).send(rent({ lines: [{ accountId: id('5401'), amount: 90_000_00 }] })).expect(200);
    expect(await get(p)).toMatchObject({ status: 'PENDING', version: 2, amount: 90_000_00 });
    expect((await paid(p, today, 409)).code).toBe('PAYMENT_STATE');
    expect((await decide('ceo', p, 'APPROVED', 409, 1)).code).toBe('PAYMENT_CHANGED');
    await decide('ceo', p, 'REJECTED');
    expect((await alerts('finance', 'PAYMENT_REJECTED'))[0].data).toMatchObject({ paymentId: p, reason: 'Too high' });
    await fin.post(`/api/finance/payments/${p}/cancel`).expect(201);
    expect((await fin.put(`/api/finance/payments/${p}`).send(rent()).expect(409)).body.code).toBe('PAYMENT_STATE');
  });

  it('can have its approval withdrawn until it is paid', async () => {
    const p = await prepare();
    await decide('ceo', p);
    await decide('ceo', p, 'REJECTED');
    expect((await paid(p, today, 409)).code).toBe('PAYMENT_STATE');
  });

  it('needs a reason to be rejected, and decides a list all together or not at all', async () => {
    const ceo = await as('ceo');
    const [a, b] = [await prepare(), await prepare()];
    await ceo.post('/api/finance/payments/decide').send({ items: [{ id: a, version: 1 }], decision: 'REJECTED' }).expect(400);
    await ceo.post('/api/finance/payments/decide').send({ items: [{ id: a, version: 1 }, { id: b, version: 7 }], decision: 'APPROVED' }).expect(409);
    expect((await get(a)).status).toBe('PENDING');
    await ceo.post('/api/finance/payments/decide').send({ items: [{ id: a, version: 1 }, { id: b, version: 1 }], decision: 'APPROVED' }).expect(201);
    expect([(await get(a)).status, (await get(b)).status]).toEqual(['APPROVED', 'APPROVED']);
  });

  it('can’t be dated before its approval, unless it was sent as already paid', async () => {
    const p = await prepare();
    await decide('ceo', p);
    expect((await paid(p, plus(-3), 409)).code).toBe('PAID_BEFORE');
    expect((await paid(p, plus(1), 409)).code).toBe('PAID_FUTURE');
    const charge = await prepare({ payee: 'The bank', memo: 'Transfer fee', alreadyPaid: true, lines: [{ accountId: id('5501'), amount: 50_00 }] });
    expect((await paid(charge, plus(-3), 409)).code).toBe('PAYMENT_STATE');
    await decide('ceo', charge);
    await paid(charge, plus(-3));
  });

  it('leaves from cash or a bank, and not towards another money account', async () => {
    const fin = await as('finance');
    const code = async (extra: object) => (await fin.post('/api/finance/payments').send(rent(extra)).expect(409)).body.code;
    expect(await code({ moneyAccountId: id('2101') })).toBe('PAYMENT_ACCOUNT');
    expect(await code({ moneyAccountId: id('2105') })).toBe('PAYMENT_ACCOUNT');
    expect(await code({ lines: [{ accountId: id('1101'), amount: 5 }] })).toBe('PAYMENT_LINES');
    expect(await code({ lines: [{ accountId: id('54'), amount: 5 }] })).toBe('NOT_LEAF');
  });

  it('is booked once when marked paid twice at the same moment', async () => {
    const p = await prepare();
    await decide('ceo', p);
    const fin = await as('finance');
    const rs = await Promise.all([1, 2, 3].map(() => fin.post(`/api/finance/payments/${p}/paid`).send({ date: today })));
    expect(rs.map((r) => r.status).sort()).toEqual([201, 409, 409]);
  });
});

describe('below the API', () => {
  it('refuses a forged approval, a changed payment and an entry that differs from what was approved', async () => {
    const p = await prepare();
    expect(await pgError(sql`update finance_payments set status = 'APPROVED' where id = ${p}`)).toBe('FIN_NEEDS_APPROVAL');
    const forge = (by: string, standingInFor: string | null = null) =>
      pgError(sql`insert into finance_approvals (company_id, payment_id, version, decision, decided_by, standing_in_for, snapshot) select company_id, id, 1, 'APPROVED', ${users[by]}, ${standingInFor}, '{}' from finance_payments where id = ${p}`);
    expect(await forge('finance')).toBe('FIN_NOT_APPROVER');
    expect(await forge('gm', users.ceo)).toBe('FIN_NOT_APPROVER');
    await decide('ceo', p);
    expect(await pgError(sql`update finance_payments set amount = 1 where id = ${p}`)).toBe('FIN_PAYMENT_STATE');
    expect(await pgError(sql`update finance_payment_lines set amount = 1 where payment_id = ${p}`)).toBe('FIN_PAYMENT_STATE');
    expect(await pgError(sql`update finance_approvals set decision = 'REJECTED'`)).toContain('append-only');
    // The same approval behind a different amount, and behind another account.
    for (const [acc, amount] of [['1102', 30_000_00], ['1101', 25_000_00]] as const) {
      const [e] = (await db.execute(sql`insert into finance_entries (company_id, entry_date, memo, source, payment_id, created_by) select company_id, ${today}, 'Forged', 'PAYMENT', id, prepared_by from finance_payments where id = ${p} returning id`)).rows;
      await db.execute(sql`insert into finance_lines (company_id, entry_id, account_id, position, amount) select company_id, ${e.id}, ${id('5401')}::uuid, 0, ${amount}::bigint from finance_payments where id = ${p}`);
      await db.execute(sql`insert into finance_lines (company_id, entry_id, account_id, position, amount) select company_id, ${e.id}, ${id(acc)}::uuid, 1, ${-amount}::bigint from finance_payments where id = ${p}`);
      expect(await pgError(sql`update finance_entries set status = 'POSTED', posted_at = now(), posted_by = created_by where id = ${e.id}`)).toBe('FIN_NEEDS_APPROVAL');
      await db.execute(sql`delete from finance_entries where id = ${e.id}`);
    }
    await paid(p);
  });
});

describe('undoing a receipt', () => {
  it('goes to the CEO first, because the money goes back out', async () => {
    const fin = await as('finance');
    const e = (await fin.post('/api/finance/entries').send({ date: today, memo: 'Developer paid', lines: [{ accountId: id('1102'), amount: 40_000_00 }, { accountId: id('1201'), amount: -40_000_00 }] }).expect(201)).body.id;
    await fin.post(`/api/finance/entries/${e}/post`).expect(201);
    expect((await fin.post(`/api/finance/entries/${e}/reverse`).send({ date: today, reason: 'Not ours' }).expect(409)).body.code).toBe('NEEDS_APPROVAL');
    const p = (await fin.post(`/api/finance/entries/${e}/ask-reversal`).send({ reason: 'Not ours' }).expect(201)).body.id;
    expect((await fin.post(`/api/finance/entries/${e}/ask-reversal`).send({ reason: 'Again' }).expect(409)).body.code).toBe('ALREADY_ASKED');
    expect(await get(p)).toMatchObject({ kind: 'REVERSAL', amount: 40_000_00, lines: [{ accountCode: '1102', amount: -40_000_00 }, { accountCode: '1201', amount: 40_000_00 }] });
    await decide('ceo', p);
    await paid(p);
    expect((await get(p)).status).toBe('PAID');
    expect((await fin.get(`/api/finance/entries/${e}`)).body.reversedBy).toBeTruthy();
    expect((await fin.post(`/api/finance/entries/${e}/ask-reversal`).send({ reason: 'Again' }).expect(409)).body.code).toBe('REVERSED');
  });

  it('is not asked for when no money goes out', async () => {
    const fin = await as('finance');
    const e = (await fin.post('/api/finance/entries').send({ date: today, memo: 'Rent owed', lines: [{ accountId: id('5401'), amount: 5 }, { accountId: id('2101'), amount: -5 }] }).expect(201)).body.id;
    await fin.post(`/api/finance/entries/${e}/post`).expect(201);
    expect((await fin.post(`/api/finance/entries/${e}/ask-reversal`).send({ reason: 'Wrong' }).expect(409)).body.code).toBe('NOT_MONEY_OUT');
  });
});

describe('handing the approval over', () => {
  const hand = async (to: string, from: string, until: string, status = 201) => (await (await as('ceo')).post('/api/finance/approver/handover').send({ toUserId: users[to], from, until }).expect(status)).body;

  it('gives it to the GM for the set dates only, and shows it was a stand-in', async () => {
    expect((await hand('finance', today, plus(3), 409)).code).toBe('APPROVER_PERSON');
    expect((await hand('gm', plus(-1), plus(3), 409)).code).toBe('HANDOVER_DATES');
    await hand('gm', plus(2), plus(5));
    const p = await prepare();
    expect((await decide('gm', p, 'APPROVED', 409)).code).toBe('NOT_APPROVER');
    expect((await hand('gm', today, plus(1), 409)).code).toBe('HANDOVER_EXISTS');
    const ceo = await as('ceo');
    await ceo.delete('/api/finance/approver/handover').expect(200);
    expect(await hand('gm', today, plus(3))).toMatchObject({ handover: { to: { id: users.gm }, active: true }, canApprove: true });
    expect((await alerts('gm', 'APPROVAL_HANDED')).length).toBeGreaterThan(0);
    await decide('gm', p);
    expect((await get(p)).decision).toMatchObject({ byName: 'Khaled Amer', forName: 'Hossam Galal' });
    await paid(p);
  });

  it('ends by itself after the last day, or as soon as the CEO takes it back', async () => {
    const p = await prepare();
    await db.execute(sql`update finance_handovers set start_date = ${plus(-5)}, end_date = ${plus(-1)} where ended_at is null`);
    expect((await decide('gm', p, 'APPROVED', 409)).code).toBe('NOT_APPROVER');
    await hand('gm', today, plus(3));
    await (await as('ceo')).delete('/api/finance/approver/handover').expect(200);
    expect((await decide('gm', p, 'APPROVED', 409)).code).toBe('NOT_APPROVER');
    const h = (await (await as('ceo')).get('/api/finance/history?limit=5')).body.items.map((x: { type: string }) => x.type);
    expect(h).toContain('APPROVAL_TAKEN_BACK');
    expect(h).toContain('APPROVAL_HANDED');
  });

  it('can pass for good, and the old approver loses it', async () => {
    const p = await prepare();
    await (await as('ceo')).put('/api/finance/approver').send({ userId: users.gm }).expect(200);
    expect((await decide('ceo', p, 'APPROVED', 409)).code).toBe('NOT_APPROVER');
    await decide('gm', p);
    // The GM leaves the role: payments wait, and a CEO can choose again.
    await db.execute(sql`update memberships set is_active = false where user_id = ${users.gm}`);
    expect((await (await as('ceo')).get('/api/finance/approver')).body).toMatchObject({ approver: null, canChoose: true });
  });
});

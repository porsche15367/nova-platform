import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { sql } from 'drizzle-orm';
import { addMonths, type AccountItem, type InvoiceDetail, type InvoiceItem, type PaymentDetail, type SupplierDetail, type SupplierStatement, type SupplierSummary, type TaxMonth } from '@nova/shared';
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
const fin = () => as('finance');
const pgError = (q: ReturnType<typeof sql>) => db.execute(q).then(() => 'accepted', (e) => (e.cause ?? e).message as string);
async function send(path: string, b: object, status = 201) {
  return (await (await fin()).post(`/api/finance/${path}`).send(b).expect(status)).body;
}
const read = async (path: string) => (await (await fin()).get(`/api/finance/${path}`).expect(200)).body;
const invoice = async (i: string): Promise<InvoiceDetail> => read(`invoices/${i}`);
const supplier = async (s: string): Promise<SupplierDetail> => read(`suppliers/${s}`);
let print = '';
let tower = '';
const bill = (extra: object = {}, status = 201) =>
  send('invoices', { supplierId: print, supplierNumber: 'INV 145', date: plus(-10), dueDate: plus(20), memo: 'Flyers', lines: [{ accountId: id('5204'), amount: 1_000_00 }, { accountId: id('1203'), amount: 140_00 }], ...extra }, status);
const pay = (s: string, invoices: Array<[string, number]>, extra: object = {}, status = 201) =>
  send('payments', { payee: 'Anyone', memo: 'Invoices', moneyAccountId: id('1102'), alreadyPaid: false, lines: [], supplier: { id: s, ahead: 0, invoices: invoices.map(([i, amount]) => ({ id: i, amount })) }, ...extra }, status);
const payment = async (p: string): Promise<PaymentDetail> => read(`payments/${p}`);
async function decide(p: string, decision = 'APPROVED') {
  await (await as('ceo')).post('/api/finance/payments/decide').send({ items: [{ id: p, version: (await payment(p)).version }], decision, reason: 'Because' }).expect(201);
}
const paid = (p: string) => send(`payments/${p}/paid`, { date: today });
/** The suppliers' accounts and the tree say the same. */
async function agree() {
  const s: SupplierSummary = await read('suppliers/summary');
  expect(s.suppliers).toBe(s.books);
  return s;
}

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
  const e = (await (await fin()).post('/api/finance/entries').send({ date: today, memo: 'Opening', opening: true, lines: [line('1102', 500_000_00), line('2101', -5_000_00), line('3101', -495_000_00)] }).expect(201)).body;
  await (await fin()).post(`/api/finance/entries/${e.id}/post`).expect(201);
  print = (await send('suppliers', { name: 'Print House', taxNumber: '123456789' })).id;
  tower = (await send('suppliers', { name: 'City Tower' })).id;
});
afterAll(async () => {
  await app?.close();
});

describe('suppliers', () => {
  it('are in the list once', async () => {
    expect((await send('suppliers', { name: 'print  house.' }, 409)).code).toBe('SUPPLIER_TAKEN');
    expect((await send('suppliers', { name: 'Print House 2', taxNumber: '123456789' }, 409)).code).toBe('SUPPLIER_TAX_TAKEN');
    expect((await read('suppliers?q=PRINTHOUSE')).items.map((s: { name: string }) => s.name)).toEqual(['Print House']);
    await (await as('gm')).post('/api/finance/suppliers').send({ name: 'Other' }).expect(403);
    await (await as('gm')).get('/api/finance/suppliers').expect(200);
    await (await as('youssef')).get('/api/finance/suppliers').expect(403);
  });

  it('keep their account in the tree', async () => {
    const f = await fin();
    expect((await f.delete(`/api/finance/accounts/${id('2101')}`).expect(409)).body.code).toBe('SYSTEM_ACCOUNT');
    expect((await f.patch(`/api/finance/accounts/${id('2101')}`).send({ active: false }).expect(409)).body.code).toBe('SYSTEM_ACCOUNT');
    expect((await send('accounts', { parentId: id('2101'), nameEn: 'Sub', nameAr: 'فرعي', isLeaf: true }, 409)).code).toBe('SYSTEM_ACCOUNT');
  });
});

describe('supplier invoices', () => {
  let first = '';
  it('from before the books are inside the opening balance', async () => {
    const old = { opening: true, supplierId: tower, supplierNumber: 'OLD1', date: `${addMonths(startMonth, -1)}-10`, dueDate: plus(30), lines: [] };
    expect((await bill({ ...old, amount: 5_000_01 }, 409)).code).toBe('INVOICE_OPENING');
    expect((await bill({ ...old, date: today, amount: 1 }, 409)).code).toBe('OPENING_DATE');
    const wrong = (await bill({ ...old, amount: 5_000_00 })).id;
    expect((await invoice(wrong)).entry).toBeNull();
    await send(`invoices/${wrong}/void`, { reason: 'Wrong amount' });
    await bill({ ...old, amount: 5_000_00 });
    // Now every pound owed in the tree belongs to a supplier.
    await agree();
  });

  it('are booked once, and never twice for the same supplier', async () => {
    const i = await bill();
    first = i.id;
    expect(i.number).toBe(3);
    const d = await invoice(first);
    expect(d).toMatchObject({ status: 'OPEN', amount: 1_140_00, left: 1_140_00, paid: 0, overdue: false, supplier: { name: 'Print House' }, entry: { date: plus(-10) } });
    const e = await read(`entries/${d.entry!.id}`);
    expect(e.source).toBe('INVOICE');
    expect(e.lines.map((l: { accountCode: string; amount: number }) => [l.accountCode, l.amount])).toEqual([['5204', 1_000_00], ['1203', 140_00], ['2101', -1_140_00]]);
    for (const supplierNumber of ['inv145', 'INV-145', 'INV ١٤٥']) {
      const no = await bill({ supplierNumber, sure: true }, 409);
      expect(no.code).toBe('INVOICE_TAKEN');
      expect(no.invoice).toMatchObject({ id: first, number: 3 });
    }
    // The database refuses it by itself.
    expect(await pgError(sql`insert into finance_invoices (company_id, number, supplier_id, supplier_number, number_key, number_like, date, due_date, memo, amount, created_by)
      select company_id, 99, supplier_id, supplier_number, number_key, number_like, date, due_date, memo, amount, created_by from finance_invoices where id = ${first}`)).toContain('finance_invoices_supplier_uq');
    // Another supplier may use the same number, and a year makes it another number.
    await bill({ supplierId: tower, lines: [{ accountId: id('5401'), amount: 30_000_00 }] });
    await bill({ supplierNumber: '145/2027', date: plus(-9) });
    await agree();
  });

  it('that only look the same are asked about first', async () => {
    for (const extra of [{ supplierNumber: '0145', date: plus(-1) }, { supplierNumber: 'X9' }]) {
      const no = await bill(extra, 409);
      expect(no.code).toBe('INVOICE_SIMILAR');
      expect(no.invoice.id).toBe(first);
    }
    const i = await bill({ supplierNumber: '0145', sure: true, taxId: 'abc123' });
    expect((await invoice(i.id)).taxId).toBe('ABC123');
    expect((await bill({ supplierId: tower, supplierNumber: 'T-1', taxId: 'ABC123', date: plus(-2) }, 409)).code).toBe('INVOICE_TAX_TAKEN');
    // Voiding frees both numbers.
    await send(`invoices/${i.id}/void`, { reason: 'Typed twice' });
    expect((await invoice(i.id)).status).toBe('VOID');
    expect((await send(`invoices/${i.id}/void`, { reason: 'Again' }, 409)).code).toBe('INVOICE_STATE');
    await bill({ supplierNumber: '0145', sure: true, taxId: 'abc123' });
    await agree();
  });

  it('need a number, a purpose and a real date', async () => {
    await bill({ supplierNumber: '' }, 400);
    await bill({ supplierNumber: ' - ' }, 400);
    expect((await bill({ supplierNumber: 'N1', lines: [] }, 409)).code).toBe('INVOICE_LINES');
    expect((await bill({ supplierNumber: 'N1', lines: [{ accountId: id('1102'), amount: 5 }] }, 409)).code).toBe('INVOICE_LINES');
    expect((await bill({ supplierNumber: 'N1', lines: [{ accountId: id('2101'), amount: 5 }] }, 409)).code).toBe('INVOICE_LINES');
    expect((await bill({ supplierNumber: 'N1', date: plus(1) }, 409)).code).toBe('PAID_FUTURE');
  });

  it('never change, and exist only with their entry', async () => {
    expect(await pgError(sql`update finance_invoices set amount = 1 where id = ${first}`)).toBe('FIN_INVOICE_STATE');
    expect(await pgError(sql`update finance_invoices set status = 'VOID' where id = ${first}`)).toBe('FIN_INVOICE_STATE');
    expect(await pgError(sql`delete from finance_invoices where id = ${first}`)).toBe('FIN_INVOICE_STATE');
    expect(await pgError(sql`delete from finance_invoice_lines where invoice_id = ${first}`)).toBe('FIN_INVOICE_STATE');
    expect(await pgError(sql`insert into finance_invoices (company_id, number, supplier_id, supplier_number, number_key, number_like, date, due_date, memo, amount, created_by)
      select company_id, 99, supplier_id, 'Z', 'Z', 'Z', date, due_date, memo, amount, created_by from finance_invoices where id = ${first}`)).toBe('FIN_INVOICE_STATE');
    await (await fin()).patch(`/api/finance/invoices/${first}`).send({ dueDate: plus(-2) }).expect(200);
    expect((await invoice(first)).overdue).toBe(true);
    const over: InvoiceItem[] = (await read('invoices?filter=OVERDUE')).items;
    expect(over.map((i) => i.id)).toEqual([first]);
    expect((await supplier(print)).overdue).toBe(1_140_00);
    expect((await agree()).ages.days30).toBe(1_140_00);
  });

  it('that come after their month was locked go into the first open day', async () => {
    await send(`months/${startMonth}/lock`, {});
    const i = await bill({ supplierNumber: 'LATE1', date: `${startMonth}-05`, dueDate: plus(30) });
    expect((await invoice(i.id)).entry!.date).toBe(`${addMonths(startMonth, 1)}-01`);
  });
});

describe('paying suppliers', () => {
  let a = '';
  let b = '';
  it('covers several invoices or part of one, and never more than is left', async () => {
    a = (await bill({ supplierNumber: 'P1', lines: [{ accountId: id('5204'), amount: 10_000_00 }] })).id;
    b = (await bill({ supplierNumber: 'P2', lines: [{ accountId: id('5204'), amount: 4_000_00 }] })).id;
    expect((await pay(print, [[a, 10_000_01]], {}, 409)).code).toBe('INVOICE_OVERPAID');
    expect((await pay(tower, [[a, 1]], {}, 409)).code).toBe('INVOICE_STATE');
    const p = (await pay(print, [[a, 6_000_00], [b, 4_000_00]])).id;
    const d = await payment(p);
    expect(d).toMatchObject({ payee: 'Print House', amount: 10_000_00, supplier: { id: print } });
    expect(d.invoices.map((i) => [i.supplierNumber, i.amount])).toEqual([['P1', 6_000_00], ['P2', 4_000_00]]);
    expect(await invoice(a)).toMatchObject({ paid: 0, pending: 6_000_00, left: 4_000_00 });
    // What waits for the CEO is already taken.
    expect((await pay(print, [[a, 4_000_01]], {}, 409)).code).toBe('INVOICE_OVERPAID');
    expect((await send(`invoices/${a}/void`, { reason: 'Mistake' }, 409)).code).toBe('INVOICE_PAID');
    const before = (await supplier(print)).owed;
    await decide(p);
    // Approved is approved: the invoices can't be swapped underneath.
    expect(await pgError(sql`delete from finance_settlements where payment_id = ${p}`)).toBe('FIN_PAYMENT_STATE');
    await paid(p);
    expect(await invoice(a)).toMatchObject({ paid: 6_000_00, pending: 0, left: 4_000_00 });
    expect((await invoice(b)).left).toBe(0);
    expect((await supplier(print)).owed).toBe(before - 10_000_00);
    expect((await read(`invoices?filter=PAID&supplierId=${print}`)).items.map((i: InvoiceItem) => i.id)).toEqual([b]);
    await agree();
  });

  it('gives the invoice back when it is rejected, changed or undone', async () => {
    const p = (await pay(print, [[a, 4_000_00]])).id;
    await decide(p, 'REJECTED');
    expect((await invoice(a)).left).toBe(4_000_00);
    await (await fin()).put(`/api/finance/payments/${p}`).send({ payee: 'x x', memo: 'Again', moneyAccountId: id('1102'), alreadyPaid: false, lines: [], supplier: { id: print, ahead: 0, invoices: [{ id: a, amount: 1_000_00 }] } }).expect(200);
    expect((await invoice(a)).left).toBe(3_000_00);
    await decide(p);
    const e = await paid(p);
    expect((await invoice(a)).paid).toBe(7_000_00);
    await send(`entries/${e.entryId}/reverse`, { date: today, reason: 'Money came back' });
    expect((await invoice(a)).paid).toBe(6_000_00);
    await agree();
  });

  it('owes it again when the cheque bounces', async () => {
    const p = (await pay(print, [[a, 4_000_00]], { chequeNumber: '55', dueDate: today })).id;
    await decide(p);
    await paid(p);
    expect((await invoice(a)).left).toBe(0);
    const { items } = await read('cheques?direction=OUT');
    await send(`cheques/${items[0].id}/bounce`, { date: today, reason: 'No funds' });
    expect((await invoice(a)).left).toBe(4_000_00);
    await agree();
  });

  it('can be ahead of the invoice and used on it later', async () => {
    const p = (await pay(tower, [], { supplier: { id: tower, ahead: 9_000_00, invoices: [] } })).id;
    const c = (await bill({ supplierId: tower, supplierNumber: 'C1', lines: [{ accountId: id('5401'), amount: 8_000_00 }] })).id;
    expect((await send(`invoices/${c}/settle`, { paymentId: p, amount: 1 }, 409)).code).toBe('PAYMENT_STATE');
    await decide(p);
    await paid(p);
    expect((await invoice(c)).ahead).toEqual([{ paymentId: p, number: expect.any(Number), paidOn: today, left: 9_000_00 }]);
    expect((await send(`invoices/${c}/settle`, { paymentId: p, amount: 8_000_01 }, 409)).code).toBe('INVOICE_OVERPAID');
    expect((await send(`invoices/${c}/settle`, { paymentId: p, amount: 5_000_00 })).left).toBe(3_000_00);
    expect((await send(`invoices/${c}/settle`, { paymentId: p, amount: 3_000_00 })).left).toBe(0);
    expect((await supplier(tower)).ahead[0].left).toBe(1_000_00);
    expect((await send(`invoices/${c}/unsettle`, { paymentId: p })).left).toBe(8_000_00);
    await agree();
  });

  it('can hold back tax, which settles the invoice in full and is owed to the Tax Authority', async () => {
    const balance = async (code: string) => (await read('accounts')).find((x: AccountItem) => x.code === code)!.balance as number;
    expect((await read('taxes')).now).toMatchObject({ HOLD_SUPPLIES: null, HOLD_SERVICES: null, HOLD_COMMISSIONS: null });
    const v = (await bill({ supplierNumber: 'H1', date: plus(-7) })).id;
    expect((await invoice(v)).vat).toBe(140_00);
    const hold = (amount: number, kind = 'HOLD_SERVICES') => ({ supplier: { id: print, ahead: 0, invoices: [{ id: v, amount: 1_140_00 }], held: { kind, amount } } });
    expect((await pay(print, [], hold(1_140_00), 409)).code).toBe('TAX_HELD');
    await pay(print, [], hold(0), 400);
    await pay(print, [], hold(30_00, 'VAT'), 400);
    const [owed, bank, tax] = [(await supplier(print)).owed, await balance('1102'), await balance('2202')];
    const p = (await pay(print, [], hold(30_00))).id;
    expect(await payment(p)).toMatchObject({ amount: 1_110_00, held: { kind: 'HOLD_SERVICES', amount: 30_00 } });
    // Only as tax held back, once, and part of what was approved.
    expect(await pgError(sql`insert into finance_payment_lines (company_id, payment_id, account_id, amount, position) select company_id, id, ${id('2202')}, -1, 9 from finance_payments where id = ${p}`)).toBe('FIN_TAX_HELD');
    await decide(p);
    expect(await pgError(sql`update finance_payments set held_kind = 'HOLD_SUPPLIES' where id = ${p}`)).toBe('FIN_PAYMENT_STATE');
    const e = await paid(p);
    expect((await invoice(v)).left).toBe(0);
    expect((await supplier(print)).owed).toBe(owed - 1_140_00);
    expect(Math.abs((await balance('1102')) - bank)).toBe(1_110_00);
    expect(Math.abs((await balance('2202')) - tax)).toBe(30_00);
    await agree();
    await send(`entries/${e.entryId}/reverse`, { date: today, reason: 'Money came back' });
    expect((await invoice(v)).left).toBe(1_140_00);
    expect(await balance('2202')).toBe(tax);
    // A cheque is written for what they get, and a bounce gives back the tax too.
    const was: TaxMonth = await read(`taxes/month?month=${today.slice(0, 7)}`);
    expect(was.totals.held).toBe(0);
    const c = (await pay(print, [], { ...hold(30_00), chequeNumber: '77', dueDate: today })).id;
    await decide(c);
    await paid(c);
    const cheque = (await read('cheques?direction=OUT')).items.find((x: { number: string }) => x.number === '77');
    expect(cheque.amount).toBe(1_110_00);
    expect(Math.abs((await balance('2202')) - tax)).toBe(30_00);
    let m: TaxMonth = await read(`taxes/month?month=${today.slice(0, 7)}`);
    expect(m.lists.held.at(-1)).toMatchObject({ amount: 30_00, party: 'Print House', kind: 'HOLD_SERVICES' });
    expect(m.totals).toMatchObject({ held: 30_00, paid: 0 });
    // Sending it to the Tax Authority is no tax held back.
    const sent = (await send('payments', { payee: 'Tax Authority', memo: 'Held back', moneyAccountId: id('1102'), alreadyPaid: false, lines: [{ accountId: id('2202'), amount: 10_00 }] })).id;
    await decide(sent);
    const gone = await paid(sent);
    m = await read(`taxes/month?month=${today.slice(0, 7)}`);
    expect(m.totals).toMatchObject({ held: 30_00, paid: 10_00 });
    expect(m.balances.heldToPay).toBe(20_00);
    await send(`entries/${gone.entryId}/reverse`, { date: today, reason: 'Mistake' });
    await send(`cheques/${cheque.id}/bounce`, { date: today, reason: 'No funds' });
    m = await read(`taxes/month?month=${today.slice(0, 7)}`);
    expect([m.totals.held, m.totals.paid, m.balances.heldToPay]).toEqual([0, 0, 0]);
    // VAT counts once the invoice has its Tax Authority ID.
    const its = (await invoice(v)).entry!.date.slice(0, 7);
    const [no, yes]: TaxMonth[] = [await read(`taxes/month?month=${its}`), (await (await fin()).patch(`/api/finance/invoices/${v}`).send({ taxId: 'ETA-H1' }).expect(200), await read(`taxes/month?month=${its}`))];
    expect(yes.claimable - no.claimable).toBe(140_00);
    expect(yes.vatDue - no.vatDue).toBe(-140_00);
    // Setting the two VAT accounts against each other is no sale and no purchase.
    const net = await send('entries', { date: today, memo: 'VAT return', lines: [{ accountId: id('2201'), amount: 50_00 }, { accountId: id('1203'), amount: -50_00 }] });
    const then: TaxMonth = await read(`taxes/month?month=${today.slice(0, 7)}`);
    await send(`entries/${net.id}/post`, {});
    const now: TaxMonth = await read(`taxes/month?month=${today.slice(0, 7)}`);
    expect(now.totals).toEqual(then.totals);
    expect(now.balances.vatToPay).toBe(then.balances.vatToPay - 50_00);
    expect((await invoice(v)).left).toBe(1_140_00);
    expect(await balance('2202')).toBe(tax);
    await agree();
  });

  it('shows in the supplier’s statement, which ends at what is owed', async () => {
    const s: SupplierStatement = await read(`suppliers/${print}/statement?from=${startMonth}&to=${today.slice(0, 7)}`);
    expect(s.opening).toBe(0);
    expect(s.closing).toBe((await supplier(print)).owed);
    expect(s.rows.some((r) => r.memo.includes('P1') && r.amount === 10_000_00)).toBe(true);
    const t: SupplierStatement = await read(`suppliers/${tower}/statement?from=${startMonth}&to=${today.slice(0, 7)}`);
    expect(t.opening).toBe(5_000_00);
    expect((await (await fin()).patch(`/api/finance/suppliers/${tower}`).send({ active: false }).expect(409)).body.code).toBe('HAS_BALANCE');
  });
});

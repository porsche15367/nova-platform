import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { sql } from 'drizzle-orm';
import { addMonths, monthEnd, STARTER_TREE, type AccountItem, type EntryItem, type TrialBalance } from '@nova/shared';
import { newEmployee, resetInfra } from './setup';
import { createApp } from '../src/main';
import { seedDemo } from '../src/seed';
import { nextCode } from '../src/finance/accounts.service';
import { DB } from '../src/common/tokens';
import type { Db } from '../src/database/db';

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

// The books start two months ago, so there are two ended months to lock and the current one stays open.
const thisMonth = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()).slice(0, 7);
const m1 = addMonths(thisMonth, -2);
const m2 = addMonths(thisMonth, -1);
const openingDate = monthEnd(addMonths(m1, -1));

let accounts: AccountItem[] = [];
const id = (code: string) => accounts.find((a) => a.code === code)!.id;
const reloadTree = async () => (accounts = (await (await as('finance')).get('/api/finance/accounts').expect(200)).body);
const line = (code: string, amount: number) => ({ accountId: id(code), amount });

async function draft(date: string, lines: Array<[string, number]>, extra: object = {}) {
  const fin = await as('finance');
  const r = await fin.post('/api/finance/entries').send({ date, memo: 'Test entry', lines: lines.map(([c, n]) => line(c, n)), ...extra }).expect(201);
  return r.body.id as string;
}
async function post(entryId: string, status = 201) {
  return (await (await as('finance')).post(`/api/finance/entries/${entryId}/post`).expect(status)).body;
}
const booked = async (date: string, lines: Array<[string, number]>) => {
  const e = await draft(date, lines);
  return { id: e, number: (await post(e)).number as number };
};
/** The database's own refusal, below the API. */
const pgError = (q: ReturnType<typeof sql>) => db.execute(q).then(() => 'accepted', (e) => (e.cause ?? e).message as string);

beforeAll(async () => {
  await resetInfra();
  app = await createApp();
  await app.init();
  db = app.get(DB);
  password = ((await seedDemo(db, 'fin-password-123')) as { password: string }).password;
});
afterAll(async () => {
  await app?.close();
});

describe('who may use the books', () => {
  it('is closed to everyone but the accountant, the CEO and the GM', async () => {
    for (const who of ['director', 'ops', 'youssef']) await (await as(who)).get('/api/finance/books').expect(403);
    for (const who of ['ceo', 'gm']) await (await as(who)).get('/api/finance/books').expect(200);
  });

  it('gives the GM no way to write through people admin', async () => {
    const { user_id, company_id, org_unit_id } = (await db.execute(sql`select m.user_id, m.company_id, m.org_unit_id from memberships m join users u on u.id = m.user_id where u.email = 'finance@nova.test'`)).rows[0];
    const gm = await as('gm');
    const person = { employeeId: await newEmployee(db, String(company_id), 'Second accountant'), email: 'second@nova.test', password: 'long-password-1', companyId: company_id, orgUnitId: org_unit_id, role: 'FINANCE' };
    await gm.post('/api/org/users').send(person).expect(403);
    await gm.post(`/api/org/users/${user_id}/password`).send({ password: 'taken-over-123' }).expect(403);
    await (await as('ceo')).post('/api/org/users').send(person).expect(201);
  });

  it('lets the CEO and the GM look but not write', async () => {
    for (const who of ['ceo', 'gm']) await (await as(who)).put('/api/finance/books').send({ startMonth: m1 }).expect(403);
  });

  it('answers only in a company with the finance module', async () => {
    const other = (await db.execute(sql`select id from companies where slug = 'nova-developments'`)).rows[0].id;
    const ag = request.agent(app.getHttpServer());
    await ag.post('/api/auth/login').send({ email: 'ceo@nova.test', password }).expect(200);
    await ag.put('/api/auth/company').send({ companyId: other }).expect(200);
    await ag.get('/api/finance/books').expect(403);
  });
});

describe('setting up', () => {
  it('builds the starter tree once, and the start can move until something is posted', async () => {
    const fin = await as('finance');
    expect((await fin.get('/api/finance/accounts').expect(409)).body.code).toBe('NOT_STARTED');
    await fin.put('/api/finance/books').send({ startMonth: thisMonth }).expect(200);
    const r = await fin.put('/api/finance/books').send({ startMonth: m1 }).expect(200);
    expect(r.body.books).toMatchObject({ startMonth: m1, openingDate, canChangeStart: true });
    await reloadTree();
    expect(accounts).toHaveLength(STARTER_TREE.length);
    expect(accounts.find((a) => a.code === '11')).toMatchObject({ isLeaf: false, moneyKind: 'CASH' });
    expect(accounts.find((a) => a.code === '1102')).toMatchObject({ isLeaf: true, moneyKind: 'CASH', type: 'ASSET', balance: 0 });
  });
});

describe('entries', () => {
  it('refuses an unbalanced entry, a single line and a group, and gives no number away', async () => {
    const fin = await as('finance');
    expect((await post(await draft(`${m1}-05`, [['5401', 100], ['2101', -90]]), 409)).code).toBe('BALANCE');
    expect((await post(await draft(`${m1}-05`, [['5401', 100]]), 409)).code).toBe('LINES');
    const r = await fin.post('/api/finance/entries').send({ date: `${m1}-05`, memo: 'On a group', lines: [line('54', 5), line('2101', -5)] }).expect(409);
    expect(r.body.code).toBe('NOT_LEAF');
    await fin.post('/api/finance/entries').send({ date: `${m1}-05`, memo: 'Half a piaster', lines: [line('5401', 0.5), line('2101', -0.5)] }).expect(400);
    const drafts = (await fin.get('/api/finance/entries?status=DRAFT').expect(200)).body.items as EntryItem[];
    for (const d of drafts) await fin.delete(`/api/finance/entries/${d.id}`).expect(200);
    expect((await booked(`${m1}-05`, [['5401', 5_000_00], ['2101', -5_000_00]])).number).toBe(1);
  });

  it('takes the opening balances once, on the day before the start', async () => {
    const lines: Array<[string, number]> = [['1102', 200_000_00], ['2105', -10_000_00], ['3101', -190_000_00]];
    const o = await draft(`${m2}-01`, lines, { opening: true });
    await post(o);
    const d = (await (await as('finance')).get(`/api/finance/entries/${o}`).expect(200)).body;
    expect(d).toMatchObject({ date: openingDate, source: 'OPENING', number: 2, total: 200_000_00 });
    expect((await post(await draft(openingDate, lines, { opening: true }), 409)).code).toBe('OPENING_TWICE');
    expect((await (await as('finance')).put('/api/finance/books').send({ startMonth: m2 }).expect(409)).body.code).toBe('ALREADY_USED');
    // A wrong one is reversed on its own date, then entered again.
    await (await as('finance')).post(`/api/finance/entries/${o}/reverse`).send({ date: `${m1}-01`, reason: 'Wrong bank balance' }).expect(201);
    await post(await draft(openingDate, lines, { opening: true }));
  });

  it('refuses dates before the start and far ahead', async () => {
    expect((await post(await draft(openingDate, [['5401', 100], ['2101', -100]]), 409)).code).toBe('BEFORE_START');
    expect((await post(await draft(`${addMonths(thisMonth, 1)}-01`, [['5401', 100], ['2101', -100]]), 409)).code).toBe('FUTURE');
  });

  it('refuses money going out in every shape, and lets money in and transfers through', async () => {
    const out: Array<Array<[string, number]>> = [
      [['5401', 100], ['1102', -100]], // rent from the bank
      [['5401', 100], ['1101', -100]], // from the cash box
      [['2101', 100], ['2105', -100]], // a cheque given
      [['2105', 100], ['1102', -100]], // a cheque clearing that nobody approved
      [['2101', 100], ['1205', -100]], // a client's cheque passed on
      [['1101', 100], ['5401', 100], ['1102', -200]], // a transfer with an expense tucked in
    ];
    for (const lines of out) expect((await post(await draft(`${m1}-10`, lines), 409)).code, JSON.stringify(lines)).toBe(lines.some(([c]) => c === '2105' || c === '1205') ? 'NEEDS_CHEQUE' : 'NEEDS_APPROVAL');
    await booked(`${m1}-10`, [['1101', 1_000_00], ['1102', -1_000_00]]);
    const receipt = await booked(`${m1}-12`, [['1102', 50_000_00], ['1201', -50_000_00]]);
    // Undoing a receipt takes the money back out.
    const r = await (await as('finance')).post(`/api/finance/entries/${receipt.id}/reverse`).send({ date: `${m1}-13`, reason: 'Not ours' }).expect(409);
    expect(r.body.code).toBe('NEEDS_APPROVAL');
  });

  it('never changes a posted entry, even from below the API', async () => {
    const fin = await as('finance');
    const e = await booked(`${m1}-15`, [['5402', 300_00], ['2101', -300_00]]);
    const b = { date: `${m1}-15`, memo: 'Changed', lines: [line('5402', 1), line('2101', -1)] };
    expect((await fin.put(`/api/finance/entries/${e.id}`).send(b).expect(409)).body.code).toBe('POSTED');
    expect((await fin.delete(`/api/finance/entries/${e.id}`).expect(409)).body.code).toBe('POSTED');
    expect((await post(e.id, 409)).code).toBe('POSTED');
    expect(await pgError(sql`update finance_entries set memo = 'x' where id = ${e.id}`)).toBe('FIN_POSTED');
    expect(await pgError(sql`delete from finance_entries where id = ${e.id}`)).toBe('FIN_POSTED');
    expect(await pgError(sql`update finance_lines set amount = amount * 2 where entry_id = ${e.id}`)).toBe('FIN_POSTED');
    expect(await pgError(sql`delete from finance_lines where entry_id = ${e.id}`)).toBe('FIN_POSTED');
    expect(await pgError(sql`insert into finance_lines (company_id, entry_id, account_id, position, amount) select company_id, entry_id, account_id, 9, 5 from finance_lines where entry_id = ${e.id} limit 1`)).toBe('FIN_POSTED');
    expect(await pgError(sql`truncate finance_lines cascade`)).toContain('append-only');
    expect(await pgError(sql`delete from finance_events`)).toContain('append-only');
  });

  it('reverses an entry once, with its exact opposite', async () => {
    const fin = await as('finance');
    const e = await booked(`${m1}-16`, [['5403', 700_00], ['2101', -700_00]]);
    expect((await fin.post(`/api/finance/entries/${e.id}/reverse`).send({ date: `${m1}-01`, reason: 'Too early' }).expect(409)).body.code).toBe('REVERSAL');
    const r = await fin.post(`/api/finance/entries/${e.id}/reverse`).send({ date: `${m1}-20`, reason: 'Typed twice' }).expect(201);
    const undo = (await fin.get(`/api/finance/entries/${r.body.id}`).expect(200)).body;
    expect(undo.reverses).toEqual({ id: e.id, number: e.number });
    expect(undo.lines.map((l: { amount: number }) => l.amount)).toEqual([-700_00, 700_00]);
    expect((await fin.get(`/api/finance/entries/${e.id}`)).body.reversedBy).toEqual({ id: r.body.id, number: r.body.number });
    expect((await fin.post(`/api/finance/entries/${e.id}/reverse`).send({ date: `${m1}-20`, reason: 'Again' }).expect(409)).body.code).toBe('REVERSED');
    expect((await fin.post(`/api/finance/entries/${r.body.id}/reverse`).send({ date: `${m1}-20`, reason: 'Undo the undo' }).expect(409)).body.code).toBe('REVERSAL');
  });

  it('numbers entries with no gaps when many are posted at once', async () => {
    const ids: string[] = [];
    for (let n = 0; n < 12; n++) ids.push(await draft(`${m1}-18`, [['5404', 10_00 + n], ['2101', -10_00 - n]]));
    const fin = await as('finance');
    // Each twice, as in a double click: one posts, the other is refused.
    const rs = await Promise.all([...ids, ...ids].map((e) => fin.post(`/api/finance/entries/${e}/post`)));
    expect(rs.filter((r) => r.status === 201)).toHaveLength(12);
    expect(rs.filter((r) => r.status === 409 && r.body.code === 'POSTED')).toHaveLength(12);
    const nums = (await db.execute(sql`select number from finance_entries where status = 'POSTED' order by number`)).rows.map((r) => r.number);
    expect(nums).toEqual(nums.map((_, i) => i + 1));
  });

  it('lists entries by page, text, number and account', async () => {
    const fin = await as('finance');
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const p: { body: { items: EntryItem[]; nextCursor: string | null } } = await fin.get(`/api/finance/entries?limit=5${cursor ? `&cursor=${cursor}` : ''}`).expect(200);
      seen.push(...p.body.items.map((i) => i.id));
      cursor = p.body.nextCursor;
    } while (cursor);
    const n = Number((await db.execute(sql`select count(*) n from finance_entries`)).rows[0].n);
    expect(new Set(seen).size).toBe(n);
    expect(seen).toHaveLength(n);
    expect((await fin.get('/api/finance/entries?q=%231')).body.items[0]).toMatchObject({ number: 1 });
    expect((await fin.get('/api/finance/entries?q=Typed twice')).body.items).toHaveLength(1);
    expect((await fin.get(`/api/finance/entries?accountId=${id('5403')}`)).body.items).toHaveLength(2);
  });
});

describe('the tree', () => {
  it('turns an unused account into a group, and never one with entries', async () => {
    const fin = await as('finance');
    const add = (parent: string, more: object = {}) => fin.post('/api/finance/accounts').send({ parentId: id(parent), nameEn: 'New one', nameAr: 'حساب جديد', isLeaf: true, ...more });
    await add('5203').expect(201);
    await reloadTree();
    expect(accounts.find((a) => a.code === '5203')).toMatchObject({ isLeaf: false });
    expect(accounts.find((a) => a.code === '520301')).toMatchObject({ isLeaf: true, type: 'EXPENSE' });
    expect((await add('5401').expect(409)).body.code).toBe('USED_PARENT');
    expect(await pgError(sql`update finance_accounts set is_leaf = false where id = ${id('5401')}`)).toContain('finance_lines_account_fk');
    expect((await add('52', { code: '5201' }).expect(409)).body.code).toBe('CODE_TAKEN');
    expect((await add('52', { code: '5399' }).expect(409)).body.code).toBe('CODE_PARENT');
  });

  it('makes everything under cash and banks a money account', async () => {
    const fin = await as('finance');
    await fin.post('/api/finance/accounts').send({ parentId: id('11'), nameEn: 'Second bank', nameAr: 'بنك ثان', isLeaf: true }).expect(201);
    await reloadTree();
    expect(accounts.find((a) => a.code === '1103')).toMatchObject({ moneyKind: 'CASH' });
    expect(await pgError(sql`update finance_accounts set money_kind = null where id = ${id('1103')}`)).toBe('FIN_ACCOUNT_FIXED');
    expect((await post(await draft(`${m1}-10`, [['5401', 100], ['1103', -100]]), 409)).code).toBe('NEEDS_APPROVAL');
  });

  it('closes an account only at zero, and deletes only unused ones', async () => {
    const fin = await as('finance');
    const patch = (c: string, b: object) => fin.patch(`/api/finance/accounts/${id(c)}`).send(b);
    expect((await patch('1102', { active: false }).expect(409)).body.code).toBe('HAS_BALANCE');
    expect((await patch('54', { active: false }).expect(409)).body.code).toBe('HAS_CHILDREN');
    expect((await patch('5', { nameEn: 'Costs' }).expect(409)).body.code).toBe('ROOT');
    await patch('5405', { active: false }).expect(200);
    expect((await post(await draft(`${m1}-10`, [['5405', 100], ['2101', -100]]), 409)).code).toBe('CLOSED_ACCOUNT');
    expect((await fin.delete(`/api/finance/accounts/${id('5401')}`).expect(409)).body.code).toBe('IN_USE');
    expect((await fin.delete(`/api/finance/accounts/${id('54')}`).expect(409)).body.code).toBe('HAS_CHILDREN');
    await fin.delete(`/api/finance/accounts/${id('1302')}`).expect(200);
    await reloadTree();
  });

  it('suggests the next code', () => {
    expect(nextCode('11', ['1101', '1102'])).toBe('1103');
    expect(nextCode('1', ['11', '12', '13', '15'])).toBe('14');
    expect(nextCode('1101', [])).toBe('110101');
  });
});

describe('reports', () => {
  it('adds up to zero, with groups holding what is under them', async () => {
    await booked(`${m2}-03`, [['1201', 114_000_00], ['4101', -100_000_00], ['2201', -14_000_00]]);
    const t: TrialBalance = (await (await as('ceo')).get(`/api/finance/trial-balance?from=${m2}&to=${m2}`).expect(200)).body;
    expect(t.totals).toEqual({ opening: 0, debit: 114_000_00, credit: 114_000_00, closing: 0 });
    const row = (c: string) => t.rows.find((r) => r.code === c)!;
    expect(row('1201')).toMatchObject({ opening: -50_000_00, debit: 114_000_00, credit: 0, closing: 64_000_00, depth: 2 });
    expect(row('11').closing).toBe(row('1101').closing + row('1102').closing + row('1103').closing);
    expect(['1', '2', '3', '4', '5'].reduce((n, c) => n + row(c).closing, 0)).toBe(0);
    // The kept totals match the lines they come from.
    const wrong = await db.execute(sql`
      select account_id from (
        select account_id, sum(debit - credit) as kept, 0 as real from finance_month_totals group by 1
        union all
        select l.account_id, 0, sum(l.amount) from finance_lines l join finance_entries e on e.id = l.entry_id where e.status = 'POSTED' group by 1
      ) x group by 1 having sum(kept) <> sum(real)`);
    expect(wrong.rows).toEqual([]);
  });

  it('shows one account with its running balance', async () => {
    const s = (await (await as('finance')).get(`/api/finance/accounts/${id('1102')}/statement?from=${m1}&to=${m2}`).expect(200)).body;
    expect(s).toMatchObject({ opening: 200_000_00, debit: 50_000_00, credit: 1_000_00, closing: 249_000_00 });
    expect(s.rows.map((r: { balance: number }) => r.balance)).toEqual([199_000_00, 249_000_00]);
  });
});

describe('locking months', () => {
  it('locks in order, only ended months with no drafts, and then refuses anything dated in them', async () => {
    const fin = await as('finance');
    const lock = (m: string) => fin.post(`/api/finance/months/${m}/lock`);
    expect((await lock(m2).expect(409)).body.code).toBe('MONTH_ORDER');
    expect((await lock(m1).expect(409)).body.code).toBe('MONTH_DRAFTS');
    const drafts = (await fin.get('/api/finance/entries?status=DRAFT&limit=100')).body.items as EntryItem[];
    for (const d of drafts) await fin.delete(`/api/finance/entries/${d.id}`).expect(200);
    await lock(m1).expect(201);
    expect((await post(await draft(`${m1}-28`, [['5401', 100], ['2101', -100]]), 409)).code).toBe('LOCKED');
    const [first] = (await fin.get('/api/finance/entries?q=%231')).body.items;
    expect((await fin.post(`/api/finance/entries/${first.id}/reverse`).send({ date: `${m1}-28`, reason: 'Late fix' }).expect(409)).body.code).toBe('LOCKED');
    await lock(m2).expect(201);
    expect((await lock(thisMonth).expect(409)).body.code).toBe('MONTH_OPEN');
  });

  it('reopens the last month with a reason the CEO can read', async () => {
    const fin = await as('finance');
    expect((await fin.post(`/api/finance/months/${m1}/reopen`).send({ reason: 'Skip' }).expect(409)).body.code).toBe('MONTH_ORDER');
    await fin.post(`/api/finance/months/${m2}/reopen`).send({}).expect(400);
    const r = await fin.post(`/api/finance/months/${m2}/reopen`).send({ reason: 'A late electricity bill' }).expect(201);
    expect(r.body.find((m: { month: string }) => m.month === m2)).toMatchObject({ status: 'OPEN', canLock: true });
    const h = (await (await as('ceo')).get('/api/finance/history?limit=1').expect(200)).body;
    expect(h.items[0]).toMatchObject({ type: 'MONTH_REOPENED', data: { month: m2, reason: 'A late electricity bill' } });
    expect(h.nextCursor).toBeTruthy();
  });
});

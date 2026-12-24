import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { sql } from 'drizzle-orm';
import { addMonths, type AccountItem, type NotificationItem, type RegularDetail } from '@nova/shared';
import { resetInfra } from './setup';
import { createApp } from '../src/main';
import { seedDemo } from '../src/seed';
import { DB } from '../src/common/tokens';
import type { Db } from '../src/database/db';
import { RegularReminders } from '../src/finance/regulars.service';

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
const pgError = (q: ReturnType<typeof sql>) => db.execute(q).then(() => 'accepted', (e) => (e.cause ?? e).message as string);

let accounts: AccountItem[] = [];
const id = (code: string) => accounts.find((a) => a.code === code)!.id;
async function send(path: string, b: object, status = 201) {
  return (await (await as('finance')).post(`/api/finance/${path}`).send(b).expect(status)).body;
}
const read = async (path: string) => (await (await as('finance')).get(`/api/finance/${path}`).expect(200)).body;
const rent = (extra: object = {}) => ({ payee: 'City Tower', memo: 'Office rent', moneyAccountId: id('1102'), every: 1, nextDue: '2027-01-31', lines: [{ accountId: id('5401'), amount: 25_000_00 }], ...extra });
const add = async (extra: object = {}, status = 201) => (await send('regular', rent(extra), status)).id as string;
const one = async (r: string): Promise<RegularDetail> => read(`regular/${r}`);
const prepare = (r: string, due: string, status = 201, extra: object = {}) =>
  send('payments', { payee: 'City Tower', memo: 'Office rent', moneyAccountId: id('1102'), alreadyPaid: false, dueDate: due, lines: [{ accountId: id('5401'), amount: 25_000_00 }], regular: { id: r, due }, ...extra }, status);

beforeAll(async () => {
  await resetInfra();
  app = await createApp();
  await app.init();
  db = app.get(DB);
  password = ((await seedDemo(db, 'pay-password-123')) as { password: string }).password;
  await (await as('finance')).put('/api/finance/books').send({ startMonth: addMonths(today.slice(0, 7), -2) }).expect(200);
  accounts = await read('accounts');
});
afterAll(async () => {
  await app?.close();
});

describe('regular payments', () => {
  it('become an ordinary payment, and the date moves on, keeping its day', async () => {
    const r = await add();
    expect(await one(r)).toMatchObject({ amount: 25_000_00, every: 1, nextDue: '2027-01-31', last: null, lines: [{ accountCode: '5401' }] });
    const p = await prepare(r, '2027-01-31');
    expect(await read(`payments/${p.id}`)).toMatchObject({ status: 'PENDING', regular: { id: r, due: '2027-01-31' } });
    expect(await one(r)).toMatchObject({ nextDue: '2027-02-28', last: { id: p.id, status: 'PENDING' } });
    await prepare(r, '2027-02-28');
    expect((await one(r)).nextDue).toBe('2027-03-31');
    expect(await pgError(sql`update finance_payments set regular_due = '2027-09-30' where id = ${p.id}`)).toContain('FIN_PAYMENT_STATE');
  });

  it('never prepare the same turn twice', async () => {
    const r = await add();
    const agent = await as('finance');
    const both = await Promise.all([1, 2].map(() => agent.post('/api/finance/payments').send({ payee: 'City Tower', memo: 'Office rent', moneyAccountId: id('1102'), alreadyPaid: false, lines: [{ accountId: id('5401'), amount: 1 }], regular: { id: r, due: '2027-01-31' } })));
    expect(both.map((x) => x.status).sort()).toEqual([201, 409]);
    expect((await prepare(r, '2027-01-31', 409)).code).toBe('REGULAR_DONE');
    // Nor by moving the date back.
    await agent.put(`/api/finance/regular/${r}`).send(rent()).expect(409);
  });

  it('wait again when their payment is cancelled, and skip what is already prepared', async () => {
    const r = await add({ nextDue: '2027-01-05' });
    const jan = await prepare(r, '2027-01-05');
    await prepare(r, '2027-02-05');
    await send(`payments/${jan.id}/cancel`, {});
    expect((await one(r)).nextDue).toBe('2027-01-05');
    await prepare(r, '2027-01-05');
    expect((await one(r)).nextDue).toBe('2027-03-05');
  });

  it('can be skipped, changed, stopped and started', async () => {
    const r = await add({ every: 3, nextDue: '2027-01-05' });
    expect(await send(`regular/${r}/skip`, { due: '2027-01-05' })).toEqual({ nextDue: '2027-04-05' });
    expect((await send(`regular/${r}/skip`, { due: '2027-01-05' }, 409)).code).toBe('REGULAR_DONE');
    await (await as('finance')).put(`/api/finance/regular/${r}`).send(rent({ every: 12, nextDue: '2027-04-10', lines: [{ accountId: id('5401'), amount: 1_00 }, { accountId: id('1203'), amount: 14 }] })).expect(200);
    expect(await one(r)).toMatchObject({ amount: 1_14, every: 12, nextDue: '2027-04-10' });
    await send(`regular/${r}/active`, { active: false });
    expect((await prepare(r, '2027-04-10', 409)).code).toBe('REGULAR_DONE');
    await send(`regular/${r}/active`, { active: true });
    await prepare(r, '2027-04-10');
    expect((await one(r)).nextDue).toBe('2028-04-10');
  });

  it('check their accounts and who changes them', async () => {
    expect((await send('regular', rent({ lines: [{ accountId: id('1102'), amount: 1 }] }), 409)).code).toBe('PAYMENT_LINES');
    expect((await send('regular', rent({ moneyAccountId: id('5401') }), 409)).code).toBe('PAYMENT_ACCOUNT');
    await add({ every: 5 }, 400);
    for (const who of ['ceo', 'gm']) {
      await (await as(who)).get('/api/finance/regular').expect(200);
      await (await as(who)).post('/api/finance/regular').send(rent()).expect(403);
    }
    await (await as('youssef')).get('/api/finance/regular').expect(403);
  });

  it('ring 5 days before, on the day, and every morning after until prepared', async () => {
    await db.execute(sql`update finance_regulars set active = false`);
    const r = await add({ nextDue: '2027-06-20' });
    const sweep = (at: string) => app.get(RegularReminders).sweep(new Date(at));
    const rung = async () => ((await (await as('finance')).get('/api/notifications?limit=50').expect(200)).body.items as NotificationItem[]).filter((n) => n.type === 'REGULAR_DUE').length;
    const after = async (at: string, n: number) => {
      await sweep(at);
      expect([at, await rung()]).toEqual([at, n]);
    };
    await after('2027-06-14T12:00:00Z', 0);
    await Promise.all([sweep('2027-06-15T12:00:00Z'), sweep('2027-06-15T12:00:00Z')]);
    await after('2027-06-17T12:00:00Z', 1);
    await after('2027-06-20T12:00:00Z', 2);
    await after('2027-06-20T15:00:00Z', 2);
    await after('2027-06-21T12:00:00Z', 3);
    await prepare(r, '2027-06-20');
    await after('2027-06-22T12:00:00Z', 3);
    await after('2027-07-15T12:00:00Z', 4);
  });
});

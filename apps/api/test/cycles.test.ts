import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { and, desc, eq } from 'drizzle-orm';
import type { AccountItem, NotificationItem, PaymentDetail, StaffCashDetail } from '@nova/shared';
import { resetInfra } from './setup';
import { campaign } from './campaigns';
import { createApp } from '../src/main';
import { seedDemo } from '../src/seed';
import { seedHr } from '../src/demo/hr';
import { addDays, businessDay } from '../src/common/time';
import { DB } from '../src/common/tokens';
import type { Db } from '../src/database/db';
import { employees, leadEvents, leads, memberships, notifications, users } from '../src/database/schema';
import { createRedis } from '../src/redis/redis.module';
import { RequestReminders } from '../src/hr/request-reminders.service';
import { EscalationService } from '../src/leads/escalation.service';
import { HandoverService } from '../src/leads/handover.service';

/** Nothing gets lost between people, everyone's work has someone above it, and nobody but the CEO signs off on themselves. */
let app: INestApplication;
let db: Db;
let seed: Awaited<ReturnType<typeof seedDemo>> & { skipped: false };
let agents: Record<string, ReturnType<typeof request.agent>> = {};
const logins: Record<string, string> = {};
const files: Record<string, string> = {};
const U = (who: string) => logins[who];

/** Everyone signs in again, without running into the limit on sign-ins from one place. */
async function again() {
  agents = {};
  const redis = createRedis();
  const keys = await redis.keys('rl:login:*');
  if (keys.length) await redis.del(keys);
  await redis.quit();
}
async function as(who: string) {
  if (!agents[who]) {
    const ag = request.agent(app.getHttpServer());
    await ag.post('/api/auth/login').send({ email: `${who}@nova.test`, password: seed.password }).expect(200);
    agents[who] = ag;
  }
  return agents[who];
}
type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';
async function call<T = Record<string, unknown>>(who: string, method: Method, path: string, b?: object, status = method === 'post' ? 201 : 200): Promise<T> {
  const r = await (await as(who))[method](`/api/${path}`).send(b);
  expect(r.status, `${who} ${method} ${path} ${JSON.stringify(r.body)}`).toBe(status);
  return r.body as T;
}
const code = async (who: string, method: Method, path: string, b?: object) => (await call<{ code: string }>(who, method, path, b, 409)).code;
const row = async (id: string) => (await db.select().from(leads).where(eq(leads.id, id)))[0];
const told = async (type: NotificationItem['type'], leadId?: string) =>
  new Set((await db.select().from(notifications).where(and(eq(notifications.type, type), leadId ? eq(notifications.leadId, leadId) : undefined))).map((n) => n.userId));
const place = async (who: string) => (await db.select().from(memberships).where(and(eq(memberships.userId, U(who)), eq(memberships.isActive, true))))[0].id;

let seq = 0;
async function newLead() {
  seq += 1;
  return (await call<{ id: string }>('ops', 'post', 'leads', { phone: `0108${String(1000000 + seq)}`, clientName: `Cycle Client ${seq}`, campaignId: await campaign('FACEBOOK'), propertyType: 'VILLA' })).id;
}
async function down(id: string, ...chain: string[]) {
  let by = 'ops';
  for (const to of chain) {
    await call(by, 'post', `leads/${id}/assign`, { toUserId: U(to) });
    by = to;
  }
  return id;
}
const withSalesman = async () => down(await newLead(), 'omar', 'mahmoud', 'youssef');
async function sell(id: string, who: string, action = 'DONE_DEAL', unit = `C-${seq}`) {
  const pages: string[] = [];
  for (let i = 0; i < 5; i++) pages.push((await (await as(who)).post('/api/attachments').attach('file', Buffer.from(`%PDF-1.4 ${i}`), { filename: `p${i}.pdf`, contentType: 'application/pdf' }).expect(201)).body.id);
  return (await call<{ dealId: string }>(who, 'post', `leads/${id}/actions`, { action, deal: { unit, value: 1_000_000 }, contractAttachmentIds: pages })).dealId;
}

beforeAll(async () => {
  await resetInfra();
  app = await createApp();
  await app.init();
  db = app.get(DB);
  seed = (await seedDemo(db, 'cycles-pass-1')) as typeof seed;
  await seedHr(db, 'cycles-pass-1');
  for (const r of await db.select({ email: users.email, login: users.id, id: employees.id }).from(users).leftJoin(employees, eq(employees.userId, users.id))) {
    const who = r.email.split('@')[0];
    logins[who] = r.login;
    if (r.id) files[who] = r.id;
  }
});
afterAll(async () => {
  vi.useRealTimers();
  await app?.close();
});

describe('a client who bought', () => {
  it('stays sold until Finance cancels, then is open again for whoever has them', async () => {
    const id = await withSalesman();
    const deal = await sell(id, 'youssef');
    expect(await code('youssef', 'post', `leads/${id}/actions`, { action: 'NOT_INTERESTED', lostReason: 'PRICE' })).toBe('DEAL_DONE');
    expect((await row(id)).status).toBe('DONE_DEAL');
    await call('finance', 'put', `deals/${deal}/status`, { status: 'CANCELLED', reason: 'No deposit' });
    expect((await row(id)).status).toBe('INTERESTED');
    expect(await told('DEAL_CANCELLED', id)).toEqual(new Set([U('youssef'), U('mahmoud'), U('omar'), U('gm')]));
    await call('youssef', 'post', `leads/${id}/actions`, { action: 'NOT_INTERESTED', lostReason: 'PRICE' });
    // What the salesman recorded since then stays when nothing is sold any more.
    await call('finance', 'put', `deals/${deal}/status`, { status: 'IN_REVIEW' });
    expect(await row(id)).toMatchObject({ status: 'DONE_DEAL', lostReason: null });
  });

  it('a reservation left standing keeps the lead reserved', async () => {
    const id = await withSalesman();
    await sell(id, 'youssef', 'RESERVATION', 'S-1');
    const done = await sell(id, 'youssef', 'DONE_DEAL', 'S-1');
    await call('finance', 'put', `deals/${done}/status`, { status: 'CANCELLED', reason: 'Wrong contract' });
    expect((await row(id)).status).toBe('RESERVATION');
  });

  it('with no accountant, the CEO hears about the deal', async () => {
    await db.update(memberships).set({ isActive: false }).where(eq(memberships.userId, U('finance')));
    const id = await withSalesman();
    await sell(id, 'youssef');
    await db.update(memberships).set({ isActive: true }).where(eq(memberships.userId, U('finance')));
    expect((await told('DEAL_CREATED', id)).has(U('ceo'))).toBe(true);
  });
});

describe('clients follow the people', () => {
  it('a salesman who changes team brings them to the new team leader', async () => {
    const id = await withSalesman();
    await call('gm', 'patch', `org/memberships/${await place('youssef')}`, { orgUnitId: seed.units.team1, role: 'SALESMAN' });
    expect(await row(id)).toMatchObject({ holderUserId: U('youssef'), teamId: seed.units.team1, teamLeaderId: U('hady'), salesManagerId: U('omar') });
    await call('hady', 'get', `leads/${id}`);
    await call('mahmoud', 'get', `leads/${id}`, undefined, 404);
    await call('gm', 'patch', `org/memberships/${await place('youssef')}`, { orgUnitId: seed.units.team3, role: 'SALESMAN' });
    expect((await row(id)).teamLeaderId).toBe(U('mahmoud'));
  });

  it('a team leader who takes another team hands the old one’s clients over, and alerts follow the seat', async () => {
    const [mine, sold] = [await down(await newLead(), 'omar', 'mahmoud'), await withSalesman()];
    const team = (await call<{ id: string }>('gm', 'post', 'org/units', { parentId: seed.units.omarUnit, kind: 'TEAM', name: 'New team' })).id;
    const move = { orgUnitId: team, role: 'TEAM_LEADER' };
    expect(await code('gm', 'patch', `org/memberships/${await place('mahmoud')}`, move)).toBe('OPEN_LEADS');
    await call('gm', 'patch', `org/memberships/${await place('mahmoud')}`, { ...move, handover: 'MANAGER' });
    expect(await row(mine)).toMatchObject({ holderUserId: U('omar'), stage: 'SALES_MANAGER' });
    // Nobody leads the old team now, and then Mahmoud does again.
    expect(await row(sold)).toMatchObject({ holderUserId: U('youssef'), teamLeaderId: null });
    await call('gm', 'patch', `org/memberships/${await place('mahmoud')}`, { orgUnitId: seed.units.team3, role: 'TEAM_LEADER' });
    expect((await row(sold)).teamLeaderId).toBe(U('mahmoud'));
    // A login turned off leaves the seat empty too.
    await call('gm', 'post', `org/users/${U('mahmoud')}/active`, { active: false });
    expect((await row(sold)).teamLeaderId).toBeNull();
    await call('gm', 'post', `org/users/${U('mahmoud')}/active`, { active: true });
    expect((await row(sold)).teamLeaderId).toBe(U('mahmoud'));
    await again();
  });

  it('a team leader who also sells gets clients on their way down as team leader, and sets no target of their own', async () => {
    await call('ceo', 'post', `org/memberships`, { userId: U('mahmoud'), companyId: seed.companyId, orgUnitId: seed.units.team3, role: 'SALESMAN' });
    await again();
    const id = await down(await newLead(), 'omar', 'mahmoud');
    expect(await row(id)).toMatchObject({ holderUserId: U('mahmoud'), stage: 'TEAM_LEADER' });
    await call('mahmoud', 'put', 'settings/targets', { userId: U('mahmoud'), interestedPerDay: 0, meetingsPerWeek: 0 }, 403);
    await call('mahmoud', 'put', 'settings/targets', { userId: U('youssef'), interestedPerDay: 3, meetingsPerWeek: 2 });
    await db.update(memberships).set({ isActive: false }).where(and(eq(memberships.userId, U('mahmoud')), eq(memberships.role, 'SALESMAN')));
    await again();
  });

  it('an open client whose holder can’t work any more is picked up, whatever the reason', async () => {
    const id = await withSalesman();
    // Only the place held now: the ones they moved on from stay off.
    const now = await place('youssef');
    await db.update(memberships).set({ isActive: false }).where(eq(memberships.id, now));
    expect(await app.get(HandoverService).sweep()).toBeGreaterThan(0);
    expect(await row(id)).toMatchObject({ holderUserId: U('mahmoud'), stage: 'TEAM_LEADER' });
    expect(await app.get(HandoverService).sweep()).toBe(0);
    await db.update(memberships).set({ isActive: true }).where(eq(memberships.id, now));
  });

  it('with no GM, a missed clock in Operations reaches the CEO', async () => {
    const id = await newLead();
    await db.update(memberships).set({ isActive: false }).where(eq(memberships.userId, U('gm')));
    await db.update(leads).set({ clockDeadline: new Date(Date.now() - 1000) }).where(eq(leads.id, id));
    expect(await app.get(EscalationService).expire(id, (await row(id)).clockSeq)).toBe('expired');
    await db.update(memberships).set({ isActive: true }).where(eq(memberships.userId, U('gm')));
    expect((await told('CLOCK_EXPIRED', id)).has(U('ceo'))).toBe(true);
  });
});

describe('nobody signs off on themselves', () => {
  it('HR can’t change the papers on their own file, nor a GM the details of their own login', async () => {
    const add = async (id: string, status: number) => (await as('hr')).post(`/api/hr/employees/${id}/papers`).field('kind', 'CONTRACT').attach('file', Buffer.from('%PDF-1.4 x'), { filename: 'c.pdf', contentType: 'application/pdf' }).expect(status);
    expect((await add(files.hr, 409)).body.code).toBe('OWN_FILE');
    await add(files.mona, 201);
    await call('gm', 'patch', `org/users/${U('gm')}`, { name: 'Someone Else' }, 403);
  });

  it('staff cash is on a real employee, who neither approves nor settles it', async () => {
    await call('finance', 'put', 'finance/books', { startMonth: businessDay().slice(0, 7) });
    const accounts = await call<AccountItem[]>('finance', 'get', 'finance/accounts');
    const acc = (c: string) => accounts.find((x) => x.code === c)!.id;
    const cash = (employeeId?: string) => ({ payee: 'Anyone', memo: 'Exhibition', moneyAccountId: acc('1101'), alreadyPaid: false, lines: [], staff: { amount: 100_00, settleBy: addDays(businessDay(), 5), employeeId } });
    // Nobody approves payments yet, so the CEO is asked to choose someone.
    const first = await call<{ id: string }>('finance', 'post', 'finance/payments', cash(files.finance));
    expect(await told('APPROVER_MISSING')).toEqual(new Set([U('ceo')]));
    await call('ceo', 'put', 'finance/approver', { userId: U('ceo') });
    expect(await code('finance', 'post', 'finance/payments', cash())).toBe('STAFF_PERSON');
    const people = await call<Array<{ id: string }>>('finance', 'get', 'finance/staff-cash/people');
    expect(people.map((p) => p.id)).toContain(files.gm);

    await call('ceo', 'post', 'finance/approver/handover', { toUserId: U('gm'), from: businessDay(), until: businessDay() });
    const toGm = await call<{ id: string }>('finance', 'post', 'finance/payments', cash(files.gm));
    expect(await call<PaymentDetail>('finance', 'get', `finance/payments/${toGm.id}`)).toMatchObject({ payee: 'Khaled Amer', staffEmployeeId: files.gm });
    expect(await code('gm', 'post', 'finance/payments/decide', { items: [{ id: toGm.id, version: 1 }], decision: 'APPROVED' })).toBe('OWN_PAYOUT');

    // The accountant's own cash is settled by whoever approves payments.
    await call('ceo', 'post', 'finance/payments/decide', { items: [{ id: first.id, version: 1 }], decision: 'APPROVED' });
    await call('finance', 'post', `finance/payments/${first.id}/paid`, { date: businessDay() });
    const settle = { date: businessDay(), lines: [{ accountId: acc('5204'), amount: 100_00 }] };
    expect((await call<StaffCashDetail>('finance', 'get', `finance/staff-cash/${first.id}`)).canSettle).toBe(false);
    expect(await code('finance', 'post', `finance/staff-cash/${first.id}/settle`, settle)).toBe('STAFF_CASH_OWN');
    expect(await call<StaffCashDetail>('ceo', 'post', `finance/staff-cash/${first.id}/settle`, settle)).toMatchObject({ left: 0, name: 'Laila Hamed' });
  });

  it('the CEO hears when a closed month is opened again', async () => {
    const month = businessDay().slice(0, 7);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(`${addDays(`${month}-28`, 10)}T09:00:00Z`));
    await again();
    await call('finance', 'post', `finance/months/${month}/lock`);
    await call('finance', 'post', `finance/months/${month}/reopen`, { reason: 'A late invoice' });
    vi.useRealTimers();
    await again();
    expect(await told('MONTH_REOPENED')).toEqual(new Set([U('ceo')]));
  });
});

describe('requests and leave', () => {
  it('a request nobody answers is asked about again after two days, and goes a level up after four', async () => {
    const day = addDays(businessDay(), 40);
    await call('youssef', 'post', 'hr/me/leave', { kind: 'UNPAID', from: day, to: addDays(day, 3), reason: 'Family' });
    const run = async (days: number) => {
      const now = new Date(`${addDays(businessDay(), days)}T12:00:00Z`);
      await app.get(RequestReminders).sweep(now);
      await app.get(RequestReminders).sweep(now);
      return (await db.select().from(notifications).where(eq(notifications.type, 'REQUEST_WAITING'))).map((n) => n.userId);
    };
    expect(await run(1)).toEqual([]);
    expect(await run(2)).toEqual([U('mahmoud')]);
    expect((await run(4)).sort()).toEqual([U('mahmoud'), U('mahmoud'), U('hr')].sort());
    expect(await run(9)).toHaveLength(3);
  });

  it('an approved leave with clients booked tells the manager to cover them', async () => {
    const id = await withSalesman();
    const day = addDays(businessDay(), 3);
    await call('youssef', 'post', `leads/${id}/actions`, { action: 'CALL_BACK', callbackAt: `${day}T10:00:00Z` });
    const leave = await call<{ id: string }>('hr', 'post', `hr/leave/employees/${files.youssef}`, { kind: 'UNPAID', from: day, to: addDays(day, 3), reason: 'Travel' });
    expect(leave.id).toBeTruthy();
    const [n] = await db.select().from(notifications).where(eq(notifications.type, 'LEAVE_COVER')).orderBy(desc(notifications.createdAt));
    expect(n).toMatchObject({ userId: U('mahmoud'), data: { n: 1, name: 'Youssef Magdy' } });
  });
});

describe('history', () => {
  it('says when a client went back to Operations', async () => {
    const id = await down(await newLead(), 'nadia');
    for (const who of ['tarek', 'hana', 'sherif']) await db.update(users).set({ isActive: false }).where(eq(users.id, U(who)));
    await call('gm', 'post', `org/users/${U('nadia')}/active`, { active: false });
    const [e] = await db.select().from(leadEvents).where(and(eq(leadEvents.leadId, id), eq(leadEvents.type, 'BACK_TO_OPERATIONS')));
    expect(e).toMatchObject({ actorUserId: U('gm'), data: { fromUserId: U('nadia') } });
    expect(await told('LEADS_LEFT')).toEqual(new Set([U('gm'), U('ceo'), U('ops')]));
  });
});

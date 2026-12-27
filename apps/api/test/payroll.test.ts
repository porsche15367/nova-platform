import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { and, eq, sql } from 'drizzle-orm';
import {
  addMonths,
  insuranceLaw,
  monthEnd,
  monthlyTax,
  type AccountItem,
  type CommissionApprovals,
  type DealCommission,
  type EntryDetail,
  type NotificationItem,
  type OwnPay,
  type PaymentDetail,
  type Payroll,
  type PayrollMonthItem,
  type PayrollRow,
  type PayrollSetup,
} from '@nova/shared';
import { resetInfra } from './setup';
import { campaign } from './campaigns';
import { createApp } from '../src/main';
import { seedDemo } from '../src/seed';
import { seedHr } from '../src/demo/hr';
import { businessDay } from '../src/common/time';
import { DB } from '../src/common/tokens';
import type { Db } from '../src/database/db';
import { attendanceDays, employees, employeeSalaries, leaveRequests, users } from '../src/database/schema';
import { CommissionFiller } from '../src/finance/commissions.service';
import { PayrollReminders } from '../src/hr/payroll-reminders.service';

let app: INestApplication;
let db: Db;
let seed: Awaited<ReturnType<typeof seedDemo>> & { skipped: false };
let agents: Record<string, ReturnType<typeof request.agent>> = {};
const logins: Record<string, string> = {};
const U = (who: string) => logins[who];
const ids: Record<string, string> = {};

/** The month the commission is approved in, and the two months paid after it. They lie ahead, so nothing is dated before the server's own clock. */
const M0 = addMonths(new Date().toISOString().slice(0, 7), 1);
const M1 = addMonths(M0, 1);
const M2 = addMonths(M0, 2);
function go(day: string) {
  vi.setSystemTime(new Date(`${day}T09:00:00Z`));
  // Logins last a week.
  agents = {};
}

async function as(who: string) {
  if (!agents[who]) {
    const ag = request.agent(app.getHttpServer());
    await ag.post('/api/auth/login').send({ email: `${who}@nova.test`, password: seed.password }).expect(200);
    agents[who] = ag;
  }
  return agents[who];
}

let phoneSeq = 0;
async function newLead() {
  phoneSeq += 1;
  const r = await (await as('ops'))
    .post('/api/leads')
    .send({ phone: `0109${String(1000000 + phoneSeq).slice(-7)}`, clientName: `Pay Client ${phoneSeq}`, campaignId: await campaign('FACEBOOK'), propertyType: 'APARTMENT' });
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

type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';
async function call<T>(who: string, method: Method, path: string, b?: object, status = method === 'post' ? 201 : 200): Promise<T> {
  const r = await (await as(who))[method](`/api/${path}`).send(b);
  expect(r.status, `${method} ${path} ${JSON.stringify(r.body)}`).toBe(status);
  return r.body as T;
}
const code = async (who: string, method: Method, path: string, b?: object) => (await call<{ code: string }>(who, method, path, b, 409)).code;
const payroll = (month: string, who = 'hr') => call<Payroll>(who, 'get', `hr/payroll/${month}`);
const rowOf = (p: Payroll, who: string): PayrollRow => p.rows.find((r) => r.employeeId === ids[who])!;
const line = (r: PayrollRow, kind: string) => r.lines.filter((l) => l.kind === kind).reduce((n, l) => n + l.amount, 0);
const pay = (who: string) => call<OwnPay>(who, 'get', 'hr/me/pay');
const commission = () => call<CommissionApprovals>('ceo', 'get', 'hr/payroll/commission');
const alerts = async (who: string, type: string) => (await call<{ items: NotificationItem[] }>(who, 'get', 'notifications?limit=100')).items.filter((n) => n.type === type);

let accounts: AccountItem[] = [];
const acc = (c: string) => accounts.find((x) => x.code === c)!.id;
const balance = async (c: string) => Number((await db.execute(sql`select coalesce(sum(debit - credit), 0) as n from finance_month_totals where account_id = ${acc(c)}`)).rows[0].n);
const settings = () => ({ firstMonth: M1, payDay: 28, bankAccountId: acc('1102'), cashAccountId: acc('1101'), freeMinutes: 60, tax: true, insurance: true, law: null });

beforeAll(async () => {
  await resetInfra();
  vi.useFakeTimers({ toFake: ['Date'] });
  go(`${M0}-15`);
  app = await createApp();
  await app.init();
  db = app.get(DB);
  seed = (await seedDemo(db, 'payroll-pass-1')) as typeof seed;
  await seedHr(db, 'payroll-pass-1');
  for (const r of await db.select({ email: users.email, login: users.id, id: employees.id }).from(users).leftJoin(employees, eq(employees.userId, users.id))) {
    const who = r.email.split('@')[0];
    logins[who] = r.login;
    if (r.id) ids[who] = r.id;
  }
  await call('finance', 'put', 'finance/books', { startMonth: addMonths(M0, -2) });
  await call('ceo', 'put', 'finance/approver', { userId: U('ceo') });
  accounts = await call('finance', 'get', 'finance/accounts');
});
afterAll(async () => {
  vi.useRealTimers();
  await app?.close();
});

describe('payroll', () => {
  it('has to be set up, and then replaces typed salaries and paying the team by hand', async () => {
    expect((await pay('youssef')).on).toBe(false);
    expect(await code('hr', 'get', `hr/payroll/${M0}`)).toBe('PAY_NOT_SET');
    expect(await code('youssef', 'post', 'hr/me/advances', { amount: 100_00, months: 1, reason: 'Rent' })).toBe('PAY_NOT_SET');
    const salaries = [{ accountId: acc('5301'), amount: 100_000_00 }];
    const typed = { payee: 'Staff', memo: 'Salaries', moneyAccountId: acc('1102'), alreadyPaid: false, lines: salaries };
    const regular = await call<{ id: string }>('finance', 'post', 'finance/regular', { payee: 'Staff', memo: 'Salaries', moneyAccountId: acc('1102'), every: 1, nextDue: `${M1}-28`, lines: salaries });
    const setup = await call<PayrollSetup>('hr', 'get', 'hr/payroll/setup');
    expect(setup).toMatchObject({ settings: null, canChangeStart: true, regulars: [{ id: regular.id }] });
    await call('youssef', 'get', 'hr/payroll/setup', undefined, 403);
    await call('gm', 'put', 'hr/payroll/setup', settings(), 403);
    expect(await code('hr', 'put', 'hr/payroll/setup', { ...settings(), bankAccountId: null, cashAccountId: null })).toBe('PAY_ACCOUNT');
    expect((await call<PayrollSetup>('hr', 'put', 'hr/payroll/setup', settings())).settings).toEqual(settings());
    expect(await code('finance', 'post', 'finance/payments', typed)).toBe('PAYROLL_ACCOUNT');
    expect(await code('finance', 'post', `finance/regular/${regular.id}/active`, { active: true })).toBe('PAYROLL_ACCOUNT');
    expect((await pay('youssef')).on).toBe(true);
  });

  it('takes a share of commission once the CEO approves it, for the month after', async () => {
    const dev = (await call<{ id: string }>('ops', 'post', 'inventory/developers', { name: 'Pay Dev' })).id;
    const project = (await call<{ id: string }>('ops', 'post', 'inventory/projects', { developerId: dev, name: 'Pay Project' })).id;
    await call('finance', 'put', 'finance/commissions/terms', { developerId: dev, projectId: null, rate: 250, parts: [{ clientPercent: 500, share: 10_000, days: 30 }] });
    for (const [role, percent] of [['SALESMAN', 2000], ['TEAM_LEADER', 700], ['SALES_MANAGER', 500], ['DIRECTOR', 0], ['GM', 0]] as const) await call('ceo', 'post', 'finance/team/rates', { role, percent, startsOn: `${M0}-01`, reason: 'Agreed' });
    const unit = (await call<{ id: string }>('ops', 'post', 'inventory/properties', { projectId: project, code: 'P-1', propertyType: 'APARTMENT', price: 1_000_000 })).id;
    const plan = (await call<{ id: string }>('ops', 'post', `inventory/projects/${project}/plans`, { name: 'Plan', steps: [step(500, null, `${M0}-10`), step(9500, 24)] })).id;
    const lead = await newLead();
    await routeDown(lead);
    const r = await (await as('youssef')).post(`/api/leads/${lead}/actions`).send({ action: 'DONE_DEAL', deal: { propertyId: unit, value: 1_000_000, plan: { planId: plan } }, contractAttachmentIds: await uploadPages('youssef') });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const deal = r.body.dealId as string;
    await app.get(CommissionFiller).sweep();
    await call('finance', 'post', `collections/${deal}/payments`, { paidOn: `${M0}-15`, amount: 50_000_00, proofId: (await uploadPages('finance', 1))[0] });
    const part = (await call<DealCommission>('finance', 'get', `finance/commissions/deals/${deal}`)).parts[0];
    await call('finance', 'post', `finance/commissions/parts/${part.id}/earn`, { date: `${M0}-15` });

    // 25,000 of commission is Nova's, and nobody can be paid from it before the developer pays.
    expect((await commission()).waiting).toEqual([]);
    expect((await pay('youssef')).commission).toMatchObject({ developer: 5_000_00, ceo: 0, next: 0 });
    await call('finance', 'post', 'finance/commissions/receipts', { payer: 'Pay Dev', date: `${M0}-15`, accountId: acc('1102'), withheld: 0, parts: [{ id: part.id, amount: part.amount }] });
    expect((await pay('youssef')).commission).toMatchObject({ developer: 0, ceo: 5_000_00, next: 0 });
    const { waiting, canApprove } = await commission();
    expect(canApprove).toBe(true);
    expect(waiting.map((w) => w.payable).sort((a, b) => b - a)).toEqual([5_000_00, 1_750_00, 1_250_00]);
    await app.get(PayrollReminders).sweep();
    await app.get(PayrollReminders).sweep();
    expect(await alerts('ceo', 'SHARE_TO_APPROVE')).toHaveLength(1);

    const mine = waiting.find((w) => w.person.id === U('youssef'))!;
    const shares = { payee: 'xx', memo: 'Commission', moneyAccountId: acc('1101'), alreadyPaid: false, lines: [], team: { id: U('youssef'), shares: [{ id: mine.entryId, amount: 1 }] } };
    expect(await code('finance', 'post', 'finance/payments', shares)).toBe('PAYROLL_PAYS');
    const items = waiting.map((w) => ({ entryId: w.entryId, userId: w.person.id, amount: w.payable }));
    await call('hr', 'post', 'hr/payroll/commission', { items }, 403);
    expect(await code('gm', 'post', 'hr/payroll/commission', { items })).toBe('NOT_APPROVER');
    expect(await code('ceo', 'post', 'hr/payroll/commission', { items: [{ ...items[0], amount: 1 }] })).toBe('COMMISSION_MOVED');
    const done = await call<CommissionApprovals>('ceo', 'post', 'hr/payroll/commission', { items });
    expect(done.waiting).toEqual([]);
    expect(done.approved.every((x) => x.month === M1)).toBe(true);
    expect((await alerts('youssef', 'COMMISSION_APPROVED'))[0].data).toMatchObject({ amount: 5_000_00, month: M1 });
    expect((await pay('youssef')).commission).toMatchObject({ next: 5_000_00, items: [{ state: 'NEXT', month: M1 }] });

    // Taken back and approved again while no payroll holds it, and never with its share undone.
    const v = done.approved.find((x) => x.person.id === U('omar'))!;
    expect((await call<CommissionApprovals>('ceo', 'delete', `hr/payroll/commission/${v.id}`)).waiting).toHaveLength(1);
    await call('ceo', 'post', 'hr/payroll/commission', { items: items.filter((i) => i.userId === U('omar')) });
    expect(await code('finance', 'post', `finance/entries/${mine.entryId}/reverse`, { date: `${M0}-15`, reason: 'Mistake' })).toBe('SHARE_PAID');
    await expect(db.execute(sql`update commission_approvals set amount = 1`)).rejects.toThrow();
  });

  it('hands an advance over after HR, the accountant and the CEO', async () => {
    await call('youssef', 'post', 'hr/me/advances', { amount: 3_000_00, months: 3, reason: 'School fees' });
    expect(await code('youssef', 'post', 'hr/me/advances', { amount: 1_00, months: 1, reason: 'More' })).toBe('ADVANCE_WAITING');
    expect(await alerts('hr', 'ADVANCE_ASKED')).toHaveLength(1);
    const [x] = (await pay('youssef')).advances;
    await call('finance', 'post', `hr/payroll/advances/${x.id}/decide`, { approve: true }, 403);
    expect(await code('finance', 'post', `hr/payroll/advances/${x.id}/pay`, { moneyAccountId: acc('1102'), memo: 'Advance' })).toBe('ADVANCE_STATE');
    await call('hr', 'post', `hr/payroll/advances/${x.id}/decide`, { approve: true, months: 2 });
    expect(await alerts('youssef', 'ADVANCE_AGREED')).toHaveLength(1);
    expect(await alerts('finance', 'ADVANCE_TO_PAY')).toHaveLength(1);
    expect(await code('finance', 'post', 'finance/payments', { payee: 'Someone', memo: 'Advance', moneyAccountId: acc('1102'), alreadyPaid: false, lines: [{ accountId: acc('1202'), amount: 1 }] })).toBe('ADVANCE_ACCOUNT');
    const p = await call<{ id: string }>('finance', 'post', `hr/payroll/advances/${x.id}/pay`, { moneyAccountId: acc('1102'), memo: 'Advance' });
    expect(await code('finance', 'post', `hr/payroll/advances/${x.id}/pay`, { moneyAccountId: acc('1102'), memo: 'Advance' })).toBe('ADVANCE_PAID');
    expect(await code('hr', 'post', `hr/payroll/advances/${x.id}/cancel`)).toBe('ADVANCE_PAID');
    const d = await call<PaymentDetail>('ceo', 'get', `finance/payments/${p.id}`);
    expect(d).toMatchObject({ amount: 3_000_00, lines: [{ accountCode: '1202' }] });
    await call('ceo', 'post', 'finance/payments/decide', { items: [{ id: p.id, version: d.version }], decision: 'APPROVED' });
    await call('finance', 'post', `finance/payments/${p.id}/paid`, { date: `${M0}-15` });
    expect((await pay('youssef')).advances[0]).toMatchObject({ status: 'AGREED', months: 2, left: 3_000_00, payment: { status: 'PAID' } });
    expect(await balance('1202')).toBe(3_000_00);
  });

  it('works a month out from salaries, days, commission, insurance and tax', async () => {
    go(`${M1}-21`);
    const [companyId] = [seed.companyId];
    await db.insert(attendanceDays).values([
      { companyId, employeeId: ids.youssef, day: `${M1}-05`, status: 'ABSENT', dueIn: '09:00', dueOut: '17:00' },
      { companyId, employeeId: ids.youssef, day: `${M1}-06`, status: 'PRESENT', dueIn: '09:00', dueOut: '17:00', checkIn: new Date(`${M1}-06T09:00:00Z`), late: 180 },
      // Tomorrow's payroll, not this one's.
      { companyId, employeeId: ids.youssef, day: `${M1}-22`, status: 'ABSENT', dueIn: '09:00', dueOut: '17:00' },
    ]);
    await db.insert(leaveRequests).values({ companyId, employeeId: ids.mona, kind: 'OTHER', fromDay: `${M1}-08`, toDay: `${M1}-10`, days: 3, pay: 0, reason: 'Travel', status: 'APPROVED', askedBy: U('mona') });
    await call('hr', 'patch', `hr/employees/${ids.youssef}`, { insuranceNumber: '12345678', bankName: 'CIB', bankAccount: 'EG120001' });
    await call('hr', 'patch', `hr/employees/${ids.mona}`, { insuranceNumber: '12345679', insuredPay: 8_000_00 });

    const p = await payroll(M1);
    expect(p).toMatchObject({ status: 'DRAFT', from: `${M1}-01`, through: `${M1}-20`, canDecide: false });
    const y = rowOf(p, 'youssef');
    const law = insuranceLaw(M1);
    // 11,500 a month: a day is a thirtieth of it, and 2 of the 3 late hours are past the forgiven one.
    const day = 11_500_00 / 30;
    const gross = 11_500_00 + 5_000_00 - Math.round(day) - Math.round((day * 120) / 480);
    const insurance = Math.round((11_500_00 * law.employee) / 10_000);
    const tax = monthlyTax({ months: 0, net: 0, tax: 0 }, gross - insurance);
    expect(y).toMatchObject({ gross, method: 'BANK', bankAccount: 'EG120001', flags: [], companyInsurance: Math.round((11_500_00 * law.employer) / 10_000) });
    expect([line(y, 'SALARY'), line(y, 'ALLOWANCES'), line(y, 'COMMISSION'), line(y, 'INSURANCE'), line(y, 'TAX'), line(y, 'ADVANCE')]).toEqual([10_000_00, 1_500_00, 5_000_00, -insurance, -tax, -1_500_00]);
    expect(y.net).toBe(gross - insurance - tax - Math.round((gross * 5) / 10_000) - 1_500_00);
    const m = rowOf(p, 'mona');
    expect(line(m, 'UNPAID')).toBe(-Math.round(3 * day));
    expect(line(m, 'INSURANCE')).toBe(-Math.round((8_000_00 * law.employee) / 10_000));
    expect(m.flags).toEqual(['NO_BANK']);
    expect(rowOf(p, 'gm').flags).toContain('NOT_INSURED');
    expect(p.commissionNext).toBe(0);

    // A raise in the middle of the month pays each part at its own salary.
    await call('ceo', 'post', `hr/employees/${ids.rania}/salaries`, { salary: 20_000_00, allowances: 1_500_00, startsOn: `${M1}-11` });
    const length = Number(monthEnd(M1).slice(8));
    expect(line(rowOf(await payroll(M1), 'rania'), 'SALARY')).toBe(Math.round((10_000_00 * 10) / length) + Math.round((20_000_00 * (length - 10)) / length));
  });

  it('holds the commission of a cancelled deal until it is brought back', async () => {
    const [{ id, lead_id: lead }] = (await db.execute(sql`select id, lead_id from deals where unit = 'P-1'`)).rows as Array<{ id: string; lead_id: string }>;
    const status = async () => (await db.execute(sql`select status from leads where id = ${lead}`)).rows[0].status;
    expect((await call<{ code: string }>('finance', 'put', `deals/${id}/status`, { status: 'CANCELLED' }, 400)).code).toBe('CANCEL_REASON');
    await call('finance', 'put', `deals/${id}/status`, { status: 'CANCELLED', reason: 'The client backed out' });
    expect(line(rowOf(await payroll(M1), 'youssef'), 'COMMISSION')).toBe(0);
    expect((await pay('youssef')).commission).toMatchObject({ developer: 0, ceo: 0, next: 0, items: [] });
    expect((await commission()).approved).toEqual([]);
    expect(await status()).toBe('INTERESTED');
    // The CEO hears too, as the team's share was already approved.
    for (const who of ['youssef', 'mahmoud', 'omar', 'gm', 'ceo']) expect((await alerts(who, 'DEAL_CANCELLED'))[0]?.data, who).toMatchObject({ code: 'P-1', by: 'Laila Hamed', reason: 'The client backed out' });
    expect(await alerts('finance', 'DEAL_CANCELLED')).toEqual([]);
    await call('finance', 'put', `deals/${id}/status`, { status: 'IN_REVIEW' });
    expect(line(rowOf(await payroll(M1), 'youssef'), 'COMMISSION')).toBe(5_000_00);
    expect(await status()).toBe('DONE_DEAL');
    const { rows } = await db.execute(sql`select type, data ->> 'reason' as reason from lead_events where lead_id = ${lead} and type in ('DEAL_CANCELLED', 'DEAL_RESTORED') order by id`);
    expect(rows).toEqual([{ type: 'DEAL_CANCELLED', reason: 'The client backed out' }, { type: 'DEAL_RESTORED', reason: null }]);
  });

  it('is changed by HR, but never by someone for themselves', async () => {
    const add = (who: string, employee: string, kind = 'BONUS', amount = 1_000_00) => ({ who, b: { employeeId: ids[employee], kind, amount, reason: 'Eid bonus' } });
    const own = add('hr', 'hr');
    expect(await code(own.who, 'post', `hr/payroll/${M1}/extras`, own.b)).toBe('PAY_SELF');
    await call('youssef', 'post', `hr/payroll/${M1}/extras`, add('', 'youssef').b, 403);
    let p = await call<Payroll>('hr', 'post', `hr/payroll/${M1}/extras`, add('', 'mona').b);
    expect(line(rowOf(p, 'mona'), 'BONUS')).toBe(1_000_00);
    p = await call<Payroll>('hr', 'post', `hr/payroll/${M1}/extras`, add('', 'mona', 'PENALTY', 30_000_00).b);
    expect(rowOf(p, 'mona').flags).toEqual(expect.arrayContaining(['PENALTY_LIMIT', 'NEGATIVE']));
    expect(await code('hr', 'post', `hr/payroll/${M1}/send`, { net: p.totals.net })).toBe('PAY_NEGATIVE');
    const ref = rowOf(p, 'mona').lines.find((l) => l.kind === 'PENALTY')!.ref;
    p = await call<Payroll>('hr', 'delete', `hr/payroll/${M1}/extras/${ref}`);
    expect(line(rowOf(p, 'mona'), 'PENALTY')).toBe(0);
  });

  it('is sent, sent back, approved, booked, paid and told', async () => {
    let p = await payroll(M1);
    expect(await code('hr', 'post', `hr/payroll/${M1}/send`, { net: p.totals.net - 1 })).toBe('PAY_MOVED');
    expect(await code('ceo', 'post', `hr/payroll/${M1}/send`, { net: p.totals.net })).toBe('PAY_APPROVER');
    expect(await code('hr', 'get', `hr/payroll/${M2}`)).toBe('PAY_EARLY');
    p = await call<Payroll>('hr', 'post', `hr/payroll/${M1}/send`, { net: p.totals.net });
    expect(p).toMatchObject({ status: 'PENDING', preparedBy: { id: U('hr') } });
    expect(await alerts('ceo', 'PAYROLL_TO_APPROVE')).toHaveLength(1);
    // What was sent stays, whatever changes behind it.
    await db.insert(attendanceDays).values({ companyId: seed.companyId, employeeId: ids.youssef, day: `${M1}-07`, status: 'ABSENT', dueIn: '09:00', dueOut: '17:00' });
    expect((await payroll(M1)).totals).toEqual(p.totals);
    expect((await pay('youssef')).slips).toEqual([]);
    expect(await code('hr', 'post', `hr/payroll/${M1}/extras`, { employeeId: ids.mona, kind: 'BONUS', amount: 1, reason: 'Late' })).toBe('PAY_MOVED');
    await expect(db.execute(sql`update payroll_slips set net = 1`)).rejects.toThrow();
    await expect(db.execute(sql`delete from advance_repayments`)).rejects.toThrow();

    await call('hr', 'post', `hr/payroll/${M1}/decide`, { approve: true, net: p.totals.net }, 403);
    expect(await code('gm', 'post', `hr/payroll/${M1}/decide`, { approve: true, net: p.totals.net })).toBe('NOT_APPROVER');
    await call('ceo', 'post', `hr/payroll/${M1}/decide`, { approve: false, net: p.totals.net }, 400);
    p = await call<Payroll>('ceo', 'post', `hr/payroll/${M1}/decide`, { approve: false, net: p.totals.net, note: 'Check Youssef' });
    expect(p).toMatchObject({ status: 'DRAFT', note: 'Check Youssef' });
    expect(await alerts('hr', 'PAYROLL_REJECTED')).toHaveLength(1);
    expect(rowOf(p, 'youssef').lines.find((l) => l.kind === 'ABSENCE')).toMatchObject({ count: 2 });

    p = await call<Payroll>('hr', 'post', `hr/payroll/${M1}/send`, { net: p.totals.net });
    p = await call<Payroll>('ceo', 'post', `hr/payroll/${M1}/decide`, { approve: true, net: p.totals.net });
    const t = p.totals;
    expect(p.status).toBe('APPROVED');
    expect(p.payments.map((x) => [x.method, x.amount, x.status])).toEqual([['BANK', t.bank, 'APPROVED'], ['CASH', t.cash, 'APPROVED']]);
    const e = await call<EntryDetail>('finance', 'get', `finance/entries/${p.entry!.id}`);
    expect(e).toMatchObject({ source: 'PAYROLL', payrollMonth: M1, date: monthEnd(M1) });
    expect(Object.fromEntries(e.lines.map((l) => [l.accountCode, l.amount]))).toEqual({
      '5301': t.gross - t.commission,
      '2102': t.commission,
      '5302': t.companyInsurance,
      '2203': -(t.tax + t.fund),
      '2204': -(t.insurance + t.companyInsurance),
      '1202': -1_500_00,
      '2103': -t.net,
    });
    expect(t.commission).toBe(8_000_00);
    expect(await balance('2102')).toBe(0);
    expect((await call<{ people: unknown[]; extra: number }>('finance', 'get', 'finance/team/owed'))).toMatchObject({ people: [], extra: 0 });
    expect(await code('finance', 'post', `finance/entries/${p.entry!.id}/reverse`, { date: monthEnd(M1), reason: 'Mistake' })).toBe('PAYROLL_PAID');
    expect(await code('finance', 'post', `finance/payments/${p.payments[0].id}/cancel`)).toBe('PAYROLL_STATE');

    // Approved and not paid: taken back in one step, and approved again.
    p = await call<Payroll>('hr', 'post', `hr/payroll/${M1}/take-back`, { reason: 'One more bonus' });
    expect(p).toMatchObject({ status: 'DRAFT', payments: [], entry: null });
    expect(await balance('2103')).toBe(0);
    expect((await alerts('ceo', 'PAYROLL_TAKEN_BACK'))[0].data).toMatchObject({ month: M1, reason: 'One more bonus' });
    p = await call<Payroll>('hr', 'post', `hr/payroll/${M1}/send`, { net: p.totals.net });

    // The GM stands in for the CEO, and still can't approve a payroll that pays the GM.
    await call('ceo', 'post', 'finance/approver/handover', { toUserId: U('gm'), from: businessDay(), until: businessDay() });
    expect((await payroll(M1, 'gm')).canDecide).toBe(false);
    expect(await code('gm', 'post', `hr/payroll/${M1}/decide`, { approve: true, net: p.totals.net })).toBe('PAY_OWN');
    await call('ceo', 'delete', 'finance/approver/handover');
    // A deal cancelled after the payroll was sent: it goes back to HR, who sends it without that commission or once the deal is back.
    const [{ id: sold }] = (await db.execute(sql`select id from deals where unit = 'P-1'`)).rows as Array<{ id: string }>;
    await call('finance', 'put', `deals/${sold}/status`, { status: 'CANCELLED', reason: 'The client backed out' });
    expect(await code('ceo', 'post', `hr/payroll/${M1}/decide`, { approve: true, net: p.totals.net })).toBe('PAY_CANCELLED');
    await call('ceo', 'post', `hr/payroll/${M1}/decide`, { approve: false, net: p.totals.net, note: 'A deal was cancelled' });
    await call('finance', 'put', `deals/${sold}/status`, { status: 'SENT_TO_FINANCE' });
    p = await call<Payroll>('hr', 'post', `hr/payroll/${M1}/send`, { net: p.totals.net });
    p = await call<Payroll>('ceo', 'post', `hr/payroll/${M1}/decide`, { approve: true, net: p.totals.net });

    const [bank, cash] = p.payments;
    await call('finance', 'post', `finance/payments/${bank.id}/paid`, { date: `${M1}-21`, reference: 'TRF-1' });
    await app.get(PayrollReminders).sweep();
    await app.get(PayrollReminders).sweep();
    expect((await alerts('youssef', 'SALARY_PAID')).map((n) => n.data?.month)).toEqual([M1]);
    expect(await alerts('mona', 'SALARY_PAID')).toEqual([]);
    expect(await code('hr', 'post', `hr/payroll/${M1}/take-back`, { reason: 'Late idea' })).toBe('PAYROLL_PAID');
    await call('finance', 'post', `finance/payments/${cash.id}/paid`, { date: `${M1}-21` });
    expect(await balance('2103')).toBe(0);
    expect((await call<PayrollMonthItem[]>('finance', 'get', 'hr/payroll'))[0]).toMatchObject({ month: M1, status: 'APPROVED', paid: true });
    const mine = await pay('youssef');
    expect(mine.slips).toMatchObject([{ month: M1, paidOn: `${M1}-21` }]);
    expect(mine).toMatchObject({ commission: { next: 0, items: [] }, advances: [{ left: 1_500_00 }] });
    expect(await code('hr', 'put', 'hr/payroll/setup', { ...settings(), firstMonth: M2 })).toBe('PAY_STARTED');
  });

  it('puts the month before right in the next one, and ends the advance', async () => {
    go(`${M2}-25`);
    const companyId = seed.companyId;
    // An absence that was a mistake, a raise approved late, and someone who left before the end of the month they were paid for.
    await db.delete(attendanceDays).where(and(eq(attendanceDays.employeeId, ids.youssef), eq(attendanceDays.day, `${M1}-05`)));
    await db.insert(employeeSalaries).values({ companyId, employeeId: ids.mona, salary: 13_000_00, allowances: 1_500_00, startsOn: `${M1}-01`, status: 'APPROVED', askedBy: U('hr'), decidedBy: U('ceo'), decidedAt: new Date() });
    await db.update(employees).set({ leftOn: `${M1}-25` }).where(eq(employees.id, ids.rania));
    const p = await payroll(M2);
    expect(p).toMatchObject({ from: `${M1}-21`, through: `${M2}-24` });
    const day = Math.round(11_500_00 / 30);
    const y = rowOf(p, 'youssef');
    expect(line(y, 'CORRECTION')).toBe(Math.round((2 * 11_500_00) / 30) - day);
    // The day after the last payroll's was counted now.
    expect(line(y, 'ABSENCE')).toBe(-day);
    expect(line(y, 'ADVANCE')).toBe(-1_500_00);
    const m = rowOf(p, 'mona');
    expect(line(m, 'SALARY')).toBe(13_000_00);
    expect(line(m, 'CORRECTION')).toBe(3_000_00 - 300_00);
    // Nothing can be taken from someone who is no longer paid.
    expect(rowOf(p, 'rania')).toBeUndefined();

    await app.get(PayrollReminders).sweep();
    await app.get(PayrollReminders).sweep();
    expect(await alerts('hr', 'PAYROLL_DUE')).toHaveLength(1);
    await call('hr', 'post', `hr/payroll/${M2}/send`, { net: p.totals.net });
    await call('ceo', 'post', `hr/payroll/${M2}/decide`, { approve: true, net: p.totals.net });
    expect((await pay('youssef')).advances[0].left).toBe(0);
    expect(await balance('1202')).toBe(0);
    expect(await code('hr', 'post', `hr/payroll/${M1}/take-back`, { reason: 'Too late' })).toBe('PAY_ORDER');
    expect(businessDay()).toBe(`${M2}-25`);
  });
});

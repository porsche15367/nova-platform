import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { INestApplication } from '@nestjs/common';
import type Redis from 'ioredis';
import request from 'supertest';
import { eq, sql } from 'drizzle-orm';
import {
  addMonths,
  monthEnd,
  type AccountItem,
  type AttendanceToday,
  type CandidateDetail,
  type CommissionApprovals,
  type DealCommission,
  type EmployeeDetail,
  type EmployeeMoves,
  type EntryDetail,
  type HiringBoard,
  type LeavePreview,
  type LetterDetail,
  type Moves,
  type NotificationItem,
  type OpeningDetail,
  type OwnHiring,
  type OwnLeave,
  type OwnPay,
  type PaymentDetail,
  type Payroll,
  type PayrollRow,
} from '@nova/shared';
import { resetInfra } from './setup';
import { campaign } from './campaigns';
import { createApp } from '../src/main';
import { seedDemo } from '../src/seed';
import { seedHr } from '../src/demo/hr';
import { addDays, businessDay } from '../src/common/time';
import { DB, REDIS } from '../src/common/tokens';
import type { Db } from '../src/database/db';
import { employees, users } from '../src/database/schema';
import { CommissionFiller } from '../src/finance/commissions.service';
import { AttendanceClock } from '../src/hr/attendance-clock.service';
import { LeavingReminders } from '../src/hr/leaving-reminders.service';
import { PayrollReminders } from '../src/hr/payroll-reminders.service';

/**
 * One salesman through the whole of HR, only by the requests each person really makes: sent in by a friend,
 * interviewed, hired, given a login and a team, checking in, selling, paid, off, lent money, resigning, and paid
 * for the last time. The rest of the tests look at each part on its own. This one looks at what joins them.
 */
let app: INestApplication;
let db: Db;
let seed: { companyId: string; password: string; units: Record<string, string> };
let agents: Record<string, ReturnType<typeof request.agent>> = {};
const logins: Record<string, string> = {};

const M0 = addMonths(new Date().toISOString().slice(0, 7), 1);
const M1 = addMonths(M0, 1);
const M2 = addMonths(M0, 2);
const M3 = addMonths(M0, 3);
const START = `${M0}-05`;
const LAST = `${M2}-15`;

/** A moment by the clock in Cairo. */
const at = (day: string, time: string) => {
  const guess = new Date(`${day}T${time}:00Z`);
  const shown = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Africa/Cairo', dateStyle: 'short', timeStyle: 'medium' }).format(guess);
  return new Date(guess.getTime() - (new Date(`${shown.replace(' ', 'T')}Z`).getTime() - guess.getTime()));
};
function go(day: string, time = '12:00') {
  vi.setSystemTime(at(day, time));
  agents = {};
}
type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';
async function agent(who: string) {
  if (!agents[who]) {
    await app.get<Redis>(REDIS).del('rl:login:::ffff:127.0.0.1', 'rl:login:127.0.0.1', 'rl:login:::1');
    agents[who] = request.agent(app.getHttpServer());
    await agents[who].post('/api/auth/login').send({ email: `${who}@nova.test`, password: seed.password }).expect(200);
  }
  return agents[who];
}
async function call<T>(who: string, method: Method, path: string, b?: object, status = method === 'post' ? 201 : 200): Promise<T> {
  const r = await (await agent(who))[method](`/api/${path}`).send(b);
  expect(r.status, `${who} ${method} ${path} ${JSON.stringify(r.body)}`).toBe(status);
  return r.body as T;
}
const code = async (who: string, method: Method, path: string, b?: object) => (await call<{ code: string }>(who, method, path, b, 409)).code;
const alerts = async (who: string, type: string) => (await call<{ items: NotificationItem[] }>(who, 'get', 'notifications?limit=100')).items.filter((n) => n.type === type);
async function papers(who: string, n: number) {
  const ids: string[] = [];
  for (let i = 0; i < n; i++) {
    const r = await (await agent(who)).post('/api/attachments').attach('file', Buffer.from(`%PDF-1.4 ${i}`), { filename: `p${i}.pdf`, contentType: 'application/pdf' }).expect(201);
    ids.push(r.body.id);
  }
  return ids;
}
const rowOf = (p: Payroll): PayrollRow | undefined => p.rows.find((r) => r.employeeId === nour);
const line = (r: PayrollRow | undefined, kind: string) => (r?.lines ?? []).filter((l) => l.kind === kind).reduce((n, l) => n + l.amount, 0);
const pay = () => call<OwnPay>('nour', 'get', 'hr/me/pay');
let accounts: AccountItem[] = [];
const acc = (c: string) => accounts.find((x) => x.code === c)!.id;
const balance = async (c: string) => Number((await db.execute(sql`select coalesce(sum(debit - credit), 0) as n from finance_month_totals where account_id = ${acc(c)}`)).rows[0].n);

const OFFICE = { lat: 30.0444, lng: 31.2357 };
const inside = { ...OFFICE, accuracy: 10, device: 'nour-phone' };
const away = { lat: 30.02, lng: 31.49, accuracy: 10, device: 'nour-phone' };

let nour = '';
let sent = 0;
async function lead(): Promise<string> {
  sent += 1;
  const { id } = await call<{ id: string }>('ops', 'post', 'leads', { phone: `010930000${10 + sent}`, clientName: `Client ${sent}`, campaignId: await campaign('FACEBOOK'), propertyType: 'APARTMENT' });
  for (const [by, to] of [['ops', 'omar'], ['omar', 'mahmoud'], ['mahmoud', 'nour']]) await call(by, 'post', `leads/${id}/assign`, { toUserId: logins[to] });
  return id;
}
/** The developer pays Nova for the last sale. */
let late: (day: string) => Promise<unknown>;
let project = '';
let plan = '';
/** A sale whose client has paid enough for Nova's commission, and whose developer has paid it or not. */
async function sale(day: string, developerPays: boolean) {
  const unit = (await call<{ id: string }>('ops', 'post', 'inventory/properties', { projectId: project, code: `J-${sent + 1}`, propertyType: 'APARTMENT', price: 1_000_000 })).id;
  const { dealId } = await call<{ dealId: string }>('nour', 'post', `leads/${await lead()}/actions`, { action: 'DONE_DEAL', deal: { propertyId: unit, value: 1_000_000, plan: { planId: plan } }, contractAttachmentIds: await papers('nour', 5) });
  await app.get(CommissionFiller).sweep();
  await call('finance', 'post', `collections/${dealId}/payments`, { paidOn: day, amount: 50_000_00, proofId: (await papers('finance', 1))[0] });
  const [part] = (await call<DealCommission>('finance', 'get', `finance/commissions/deals/${dealId}`)).parts;
  await call('finance', 'post', `finance/commissions/parts/${part.id}/earn`, { date: day });
  const receive = (on: string) => call('finance', 'post', 'finance/commissions/receipts', { payer: 'Journey Dev', date: on, accountId: acc('1102'), withheld: 0, parts: [{ id: part.id, amount: part.amount }] });
  if (developerPays) await receive(day);
  return receive;
}
async function approveShares() {
  const { waiting } = await call<CommissionApprovals>('ceo', 'get', 'hr/payroll/commission');
  await call('ceo', 'post', 'hr/payroll/commission', { items: waiting.map((w) => ({ entryId: w.entryId, userId: w.person.id, amount: w.payable })) });
}
/** HR sends the month, the CEO approves it and the accountant pays it. */
async function payMonth(month: string, day: string) {
  let p = await call<Payroll>('hr', 'get', `hr/payroll/${month}`);
  const row = rowOf(p);
  p = await call<Payroll>('hr', 'post', `hr/payroll/${month}/send`, { net: p.totals.net, leaveOut: true });
  p = await call<Payroll>('ceo', 'post', `hr/payroll/${month}/decide`, { approve: true, net: p.totals.net });
  for (const x of p.payments) await call('finance', 'post', `finance/payments/${x.id}/paid`, { date: day });
  await app.get(PayrollReminders).sweep();
  expect(await balance('2103')).toBe(0);
  return { p, row };
}

beforeAll(async () => {
  await resetInfra();
  vi.useFakeTimers({ toFake: ['Date'] });
  go(`${M0}-01`);
  app = await createApp();
  await app.init();
  db = app.get(DB);
  seed = (await seedDemo(db, 'journey-pass-1')) as typeof seed;
  await seedHr(db, seed.password);
  for (const u of await db.select({ id: users.id, email: users.email }).from(users)) logins[u.email.split('@')[0]] = u.id;
  await call('finance', 'put', 'finance/books', { startMonth: M0 });
  await call('ceo', 'put', 'finance/approver', { userId: logins.ceo });
  accounts = await call('finance', 'get', 'finance/accounts');
  await call('hr', 'put', 'hr/payroll/setup', { firstMonth: M0, payDay: 28, bankAccountId: acc('1102'), cashAccountId: acc('1101'), freeMinutes: 60, tax: true, insurance: true, law: null });
  await call('hr', 'post', 'hr/attendance/places', { name: 'Main office', ...OFFICE, radius: 80 });
  // Every day is a workday, so any day of any month can be used here.
  await call('hr', 'put', 'hr/attendance/setup', { workDays: [0, 1, 2, 3, 4, 5, 6], startsAt: '09:00', endsAt: '17:00', grace: 15, since: `${M0}-02` });
  const dev = (await call<{ id: string }>('ops', 'post', 'inventory/developers', { name: 'Journey Dev' })).id;
  project = (await call<{ id: string }>('ops', 'post', 'inventory/projects', { developerId: dev, name: 'Journey' })).id;
  plan = (await call<{ id: string }>('ops', 'post', `inventory/projects/${project}/plans`, { name: 'Plan', steps: [{ percent: 500, months: null, date: `${M0}-10` }, { percent: 9500, months: 24, date: null }] })).id;
  await call('finance', 'put', 'finance/commissions/terms', { developerId: dev, projectId: null, rate: 250, parts: [{ clientPercent: 500, share: 10_000, days: 30 }] });
  for (const [role, percent] of [['SALESMAN', 2000], ['TEAM_LEADER', 700], ['SALES_MANAGER', 500], ['DIRECTOR', 0], ['GM', 0]] as const) await call('ceo', 'post', 'finance/team/rates', { role, percent, startsOn: `${M0}-01`, reason: 'Agreed' });
}, 60_000);
afterAll(async () => {
  vi.useRealTimers();
  await app?.close();
});

describe('one employee, from hiring to the last salary', () => {
  it('is asked for, sent in by a friend, interviewed, offered and hired', async () => {
    const board = await call<HiringBoard>('omar', 'get', 'hr/hiring');
    const job = (await call<{ id: string }>('omar', 'post', 'hr/hiring/jobs', { title: 'Property consultant', orgUnitId: board.units[0].id, wanted: 1, reason: 'New project' })).id;
    await call('ceo', 'post', `hr/hiring/jobs/${job}/decide`, { approve: true });
    await call('youssef', 'post', 'hr/me/hiring/friends', { openingId: job, name: 'Nour Samy', phone: '01007778899' });
    const c = (await call<OpeningDetail>('hr', 'get', `hr/hiring/jobs/${job}`)).candidates[0].id;
    await call('hr', 'post', `hr/hiring/candidates/${c}/interviews`, { interviewerId: logins.mahmoud, at: at(`${M0}-02`, '11:00').toISOString(), place: 'Meeting room' });
    go(`${M0}-02`);
    const [i] = (await call<OwnHiring>('mahmoud', 'get', 'hr/me/hiring')).interviews;
    await call('mahmoud', 'post', `hr/me/hiring/interviews/${i.id}/answer`, { verdict: 'YES', feedback: 'Good with people' });
    await call('hr', 'post', `hr/hiring/candidates/${c}/offer`, { jobTitle: 'Property consultant', salary: 9_000_00, allowances: 0, startsOn: START, contractKind: 'PERMANENT' });
    await call('ceo', 'post', `hr/hiring/candidates/${c}/offer/decide`, { approve: true });
    nour = (await call<{ employeeId: string }>('hr', 'post', `hr/hiring/candidates/${c}/hire`)).employeeId;
    expect((await call<CandidateDetail>('hr', 'get', `hr/hiring/candidates/${c}`)).stage).toBe('HIRED');
  });

  it('gets a login and a team from the file, and works from the first day', async () => {
    const b = { employeeId: nour, email: 'nour@nova.test', password: seed.password, orgUnitId: seed.units.team3, role: 'SALESMAN' };
    logins.nour = (await call<{ id: string }>('gm', 'post', 'org/users', b)).id;
    await call('gm', 'post', 'org/users', { ...b, employeeId: undefined, name: 'Somebody Else', email: 'else@nova.test' }, 409);
    await call('hr', 'patch', `hr/employees/${nour}`, { idNumber: '29801011234567', birthDate: '1998-01-01', insuranceNumber: '99887766', bankName: 'CIB', bankAccount: 'EG990001' });
    for (const kind of ['ID', 'CONTRACT']) await (await agent('hr')).post(`/api/hr/employees/${nour}/papers`).field('kind', kind).attach('file', Buffer.from('%PDF-1.4'), { filename: `${kind}.pdf`, contentType: 'application/pdf' }).expect(201);
    expect((await call<Moves>('hr', 'get', 'hr/moves')).joining.find((j) => j.id === nour)?.missing ?? []).toEqual([]);
    // Not at work before the first day.
    expect(await call<AttendanceToday>('nour', 'get', 'hr/me/attendance/today')).toMatchObject({ due: null, startsOn: START });
    expect(await code('nour', 'post', 'hr/me/attendance/in', inside)).toBe('NOT_WORKING');
    go(START, '09:05');
    expect((await call<AttendanceToday>('nour', 'get', 'hr/me/attendance/today')).due).toBe('IN');
    expect(await code('nour', 'post', 'hr/me/attendance/in', away)).toBe('FAR');
    await call('nour', 'post', 'hr/me/attendance/in', inside);
    await call('hr', 'post', `hr/moves/people/${nour}/property`, { name: 'Phone line', givenOn: START });
    await call('nour', 'post', `hr/me/moves/property/${(await call<EmployeeMoves>('nour', 'get', 'hr/me/moves')).property[0].id}/confirm`);
    go(START, '17:05');
    await call('nour', 'post', 'hr/me/attendance/out', inside);
  });

  it('checks in from a client meeting, and a morning meeting stands for the check-in', async () => {
    go(`${M0}-06`, '08:00');
    const id = await lead();
    await call('nour', 'post', `leads/${id}/actions`, { action: 'MEETING', meetingAt: at(`${M0}-06`, '13:00').toISOString(), meetingPlace: 'SITE' });
    go(`${M0}-06`, '09:10');
    expect((await call<AttendanceToday>('nour', 'post', 'hr/me/attendance/in', away)).day).toMatchObject({ inAt: 'MEETING', late: 0 });
    go(`${M0}-06`, '18:00');
    const other = await lead();
    await call('nour', 'post', `leads/${other}/actions`, { action: 'MEETING', meetingAt: at(`${M0}-07`, '08:30').toISOString(), meetingPlace: 'SITE' });
    go(`${M0}-08`, '01:00');
    await app.get(AttendanceClock).sweep();
    const month = await call<{ days: Array<{ day: string; state: string }> }>('nour', 'get', `hr/me/attendance?month=${M0}`);
    expect(Object.fromEntries(month.days.map((d) => [d.day.slice(8), d.state]))).toMatchObject({ '05': 'PRESENT', '06': 'PRESENT', '07': 'EXCUSED' });
  });

  it('is paid from the first day, with the commission the CEO approved a month later', async () => {
    go(`${M0}-10`);
    await sale(`${M0}-10`, true);
    await approveShares();
    expect((await pay()).commission).toMatchObject({ developer: 0, ceo: 0, next: 5_000_00 });
    go(`${M0}-28`);
    const { p, row } = await payMonth(M0, `${M0}-28`);
    const length = Number(monthEnd(M0).slice(8));
    expect(line(row, 'SALARY')).toBe(Math.round((9_000_00 * (length - 4)) / length));
    expect(line(row, 'COMMISSION')).toBe(0);
    expect(line(row, 'INSURANCE')).toBe(0);
    expect(p.commissionNext).toBeGreaterThan(0);
    expect(await alerts('nour', 'SALARY_PAID')).toHaveLength(1);
  });

  it('takes days off and an advance, and both reach the next salary with the commission', async () => {
    go(`${M1}-03`);
    // Six months pass before yearly leave, so these are casual or unpaid.
    const { balance: b } = await call<OwnLeave>('nour', 'get', 'hr/me/leave');
    expect(b.annualFrom).toBe(addMonths(M0, 6) + '-05');
    const id = await lead();
    await call('nour', 'post', `leads/${id}/actions`, { action: 'MEETING', meetingAt: at(`${M1}-10`, '12:00').toISOString(), meetingPlace: 'OFFICE' });
    const look = await call<LeavePreview>('nour', 'get', `hr/me/leave/preview?kind=UNPAID&from=${M1}-10&to=${M1}-11`);
    expect(look.meetings).toBe(1);
    await call('nour', 'post', 'hr/me/leave', { kind: 'UNPAID', from: `${M1}-10`, to: `${M1}-11`, reason: 'Moving house' });
    const [asked] = (await call<Array<{ id: string }>>('mahmoud', 'get', 'hr/leave/waiting')) as Array<{ id: string }>;
    await call('mahmoud', 'post', `hr/leave/${asked.id}/decide`, { approve: true });
    await call('hr', 'post', `hr/leave/${asked.id}/decide`, { approve: true });
    await call('nour', 'post', 'hr/me/advances', { amount: 4_000_00, months: 4, reason: 'Deposit' });
    const [x] = (await pay()).advances;
    await call('hr', 'post', `hr/payroll/advances/${x.id}/decide`, { approve: true });
    const q = await call<{ id: string }>('finance', 'post', `hr/payroll/advances/${x.id}/pay`, { moneyAccountId: acc('1102'), memo: 'Advance' });
    const d = await call<PaymentDetail>('ceo', 'get', `finance/payments/${q.id}`);
    await call('ceo', 'post', 'finance/payments/decide', { items: [{ id: q.id, version: d.version }], decision: 'APPROVED' });
    await call('finance', 'post', `finance/payments/${q.id}/paid`, { date: `${M1}-03` });

    go(`${M1}-28`);
    const { p, row } = await payMonth(M1, `${M1}-28`);
    expect(line(row, 'SALARY')).toBe(9_000_00);
    expect(line(row, 'COMMISSION')).toBe(5_000_00);
    expect(line(row, 'UNPAID')).toBe(-600_00);
    expect(line(row, 'INSURANCE')).toBeLessThan(0);
    expect(line(row, 'ADVANCE')).toBe(-1_000_00);
    expect(await balance('2102')).toBe(0);
    expect(await balance('1202')).toBe(3_000_00);
    const e = await call<EntryDetail>('finance', 'get', `finance/entries/${p.entry!.id}`);
    expect(e.lines.reduce((n, l) => n + l.amount, 0)).toBe(0);
  });

  it('resigns, and everything open is on one list', async () => {
    go(`${M2}-01`);
    await call('nour', 'post', 'hr/me/moves/resign', { lastDay: LAST, reason: 'Moving abroad' });
    await call('hr', 'post', `hr/moves/people/${nour}/leaving/decide`, { approve: true });
    for (const who of ['mahmoud', 'gm', 'finance']) expect((await alerts(who, 'LEAVING_SET')).length).toBeGreaterThan(0);
    // Sold before leaving, and the developer has not paid Nova yet.
    late = await sale(`${M2}-01`, false);
    const steps = (await call<EmployeeMoves>('hr', 'get', `hr/moves/people/${nour}`)).leaving!.steps;
    expect(Object.fromEntries(steps.map((s) => [s.step, s.n]))).toMatchObject({ LOGIN: 1, PROPERTY: 1, ADVANCE: 3_000_00, COMMISSION: 5_000_00 });
  });

  it('gives everything back, hands the clients over, and gets the last salary', async () => {
    go(LAST);
    await app.get(LeavingReminders).sweep();
    expect(await alerts('hr', 'LEAVING_DUE')).toHaveLength(1);
    await call('gm', 'post', `org/users/${logins.nour}/active`, { active: false, handover: 'MANAGER' });
    await call('hr', 'post', `hr/employees/${nour}/leave`, { day: LAST, reason: 'Moving abroad' });
    await call('hr', 'post', `hr/moves/property/${(await call<EmployeeMoves>('hr', 'get', `hr/moves/people/${nour}`)).property[0].id}/back`, { day: LAST });
    const letter = await call<{ id: string }>('hr', 'post', `hr/moves/people/${nour}/letters`, { kind: 'EXPERIENCE', language: 'ar' });
    expect(await call<LetterDetail>('hr', 'post', `hr/moves/letters/${letter.id}/answer`, { ready: true })).toMatchObject({ startDate: START, leftOn: LAST });
    go(`${M2}-28`);
    const { row } = await payMonth(M2, `${M2}-28`);
    expect(row!.flags).toContain('LAST_PAY');
    expect(line(row, 'SALARY')).toBe(Math.round((9_000_00 * 15) / Number(monthEnd(M2).slice(8))));
    // Yearly leave is earned only after six months, so there is none to pay out.
    expect(line(row, 'LEAVE_DAYS')).toBe(0);
    expect(line(row, 'ADVANCE')).toBe(-3_000_00);
    expect(row!.net).toBeGreaterThan(0);
    expect(await balance('1202')).toBe(0);
    // What is left is only the commission the developer still owes Nova.
    const left = (await call<Moves>('hr', 'get', 'hr/moves')).leaving.find((l) => l.employeeId === nour)!;
    expect(left.steps.filter((s) => !s.done).map((s) => s.step)).toEqual(['COMMISSION']);
  });

  it('still gets the commission that comes in after they left, and then nothing', async () => {
    await late(`${M2}-28`);
    await approveShares();
    go(`${M3}-28`);
    const { row } = await payMonth(M3, `${M3}-28`);
    expect(row!.lines.map((l) => l.kind).filter((k) => !['TAX', 'FUND'].includes(k))).toEqual(['COMMISSION']);
    expect(await balance('2102')).toBe(0);
    expect((await call<Moves>('hr', 'get', 'hr/moves')).leaving.find((l) => l.employeeId === nour)).toBeUndefined();
    const file = await call<EmployeeDetail>('hr', 'get', `hr/employees/${nour}`);
    expect(file).toMatchObject({ leftOn: LAST });
    expect((await call<OwnPay>('hr', 'get', `hr/employees/${nour}/pay`)).slips).toHaveLength(4);
    go(addDays(`${M3}-28`, 28));
    expect(rowOf(await call<Payroll>('hr', 'get', `hr/payroll/${addMonths(M3, 1)}`))).toBeUndefined();
    expect(businessDay() > LAST).toBe(true);
  });
});

describe('what the org chart changes', () => {
  const file = async (who: string) => (await db.select().from(employees).where(eq(employees.userId, logins[who])))[0];

  it('tells HR about a new role, and keeps one name on the login and the file', async () => {
    const { items } = await call<{ items: Array<{ userId: string; roles: Array<{ membershipId: string }> }> }>('gm', 'get', 'org/people?limit=100');
    const place = items.find((p) => p.userId === logins.dina)!.roles[0].membershipId;
    await call('gm', 'patch', `org/memberships/${place}`, { orgUnitId: seed.units.sales, role: 'OPERATIONS', handover: 'MANAGER' });
    expect((await alerts('hr', 'STAFF_MOVED'))[0].data).toMatchObject({ name: 'Dina Wael', role: 'OPERATIONS', employeeId: (await file('dina')).id });
    await call('gm', 'patch', `org/users/${logins.dina}`, { name: 'Dina Wael Hassan', phone: '01000000999' });
    expect(await file('dina')).toMatchObject({ name: 'Dina Wael Hassan', phone: '01000000999' });
  });

  it('never leaves someone paid in silence once they can no longer work', async () => {
    await call('gm', 'post', `org/users/${logins.dina}/active`, { active: false, handover: 'MANAGER' });
    expect(await alerts('hr', 'STAFF_OFF')).toHaveLength(1);
    // Nour's last day was agreed first, so turning that login off was no news.
    expect((await alerts('hr', 'STAFF_OFF'))[0].data).toMatchObject({ name: 'Dina Wael Hassan' });
    const p = await call<Payroll>('hr', 'get', `hr/payroll/${addMonths(M3, 1)}`);
    const dina = (await file('dina')).id;
    expect(p.rows.find((r) => r.employeeId === dina)?.flags).toContain('LOGIN_OFF');
  });
});

describe('someone who interviews', () => {
  it('sees the interviews in the days they ask for, and HR sees them when they leave', async () => {
    const job = (await call<{ id: string }>('ceo', 'post', 'hr/hiring/jobs', { title: 'Consultant', wanted: 1, reason: 'More work' })).id;
    const c = (await call<{ id: string }>('hr', 'post', `hr/hiring/jobs/${job}/candidates`, { name: 'Hossam Aly', phone: '01223334455', source: 'FACEBOOK' })).id;
    const day = addDays(businessDay(), 5);
    await call('hr', 'post', `hr/hiring/candidates/${c}/interviews`, { interviewerId: logins.mahmoud, at: at(day, '11:00').toISOString(), place: 'Meeting room' });
    expect(await call<LeavePreview>('mahmoud', 'get', `hr/me/leave/preview?kind=UNPAID&from=${day}&to=${day}`)).toMatchObject({ interviews: 1 });
    await call('mahmoud', 'post', 'hr/me/leave', { kind: 'UNPAID', from: day, to: day, reason: 'Travel' });
    const [e] = await db.select().from(employees).where(eq(employees.userId, logins.mahmoud));
    await call('hr', 'post', `hr/moves/people/${e.id}/leaving`, { kind: 'AGREED', lastDay: addDays(day, 10), reason: 'Agreed' });
    expect((await call<EmployeeMoves>('hr', 'get', `hr/moves/people/${e.id}`)).leaving!.steps.find((s) => s.step === 'INTERVIEWS')).toMatchObject({ n: 1, done: false });
  });
});

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { INestApplication } from '@nestjs/common';
import type Redis from 'ioredis';
import request from 'supertest';
import { and, eq, sql } from 'drizzle-orm';
import { addMonths, monthEnd, type EmployeeMoves, type LetterDetail, type Moves, type NotificationItem, type OwnLeave, type OwnPay, type Payroll, type PayrollRow } from '@nova/shared';
import { resetInfra } from './setup';
import { createApp } from '../src/main';
import { seedDemo } from '../src/seed';
import { seedHr } from '../src/demo/hr';
import { addDays, businessDay } from '../src/common/time';
import { DB, REDIS } from '../src/common/tokens';
import type { Db } from '../src/database/db';
import { attendanceDays, employees, users } from '../src/database/schema';
import { LeavingReminders } from '../src/hr/leaving-reminders.service';

let app: INestApplication;
let db: Db;
let seed: { companyId: string; password: string };
let agents: Record<string, ReturnType<typeof request.agent>> = {};
const ids: Record<string, string> = {};
const logins: Record<string, string> = {};
/** The month people leave in, and the one after. Ahead of the real clock, like the server's own dates. */
const M1 = addMonths(new Date().toISOString().slice(0, 7), 2);
const M2 = addMonths(M1, 1);

function go(day: string) {
  vi.setSystemTime(new Date(`${day}T09:00:00Z`));
  // Logins last a week, so everyone signs in again.
  agents = {};
}
type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';
async function call<T>(who: string, method: Method, path: string, b?: object, status = method === 'post' ? 201 : 200): Promise<T> {
  if (!agents[who]) {
    // Moving through the months takes more logins than the limit for a real minute.
    await app.get<Redis>(REDIS).del('rl:login:::ffff:127.0.0.1', 'rl:login:127.0.0.1', 'rl:login:::1');
    agents[who] = request.agent(app.getHttpServer());
    await agents[who].post('/api/auth/login').send({ email: `${who}@nova.test`, password: seed.password }).expect(200);
  }
  const r = await agents[who][method](`/api/${path}`).send(b);
  expect(r.status, `${method} ${path} ${JSON.stringify(r.body)}`).toBe(status);
  return r.body as T;
}
const code = async (who: string, method: Method, path: string, b?: object) => (await call<{ code: string }>(who, method, path, b, 409)).code;
const alerts = async (who: string, type: string) => (await call<{ items: NotificationItem[] }>(who, 'get', 'notifications?limit=100')).items.filter((n) => n.type === type);
const mine = (who: string) => call<EmployeeMoves>(who, 'get', 'hr/me/moves');
const of = (who: string) => call<EmployeeMoves>('hr', 'get', `hr/moves/people/${ids[who]}`);
const step = (m: EmployeeMoves, s: string) => m.leaving!.steps.find((x) => x.step === s)!;
const line = (r: PayrollRow, kind: string) => r.lines.filter((l) => l.kind === kind).reduce((n, l) => n + l.amount, 0);
const rowOf = (p: Payroll, who: string) => p.rows.find((r) => r.employeeId === ids[who])!;

beforeAll(async () => {
  await resetInfra();
  vi.useFakeTimers({ toFake: ['Date'] });
  go(`${M1}-02`);
  app = await createApp();
  await app.init();
  db = app.get(DB);
  seed = (await seedDemo(db, 'leaving-pass-1')) as typeof seed;
  await seedHr(db, 'leaving-pass-1');
  for (const r of await db.select({ email: users.email, login: users.id, id: employees.id }).from(users).leftJoin(employees, eq(employees.userId, users.id))) {
    if (r.id) ids[r.email.split('@')[0]] = r.id;
    logins[r.email.split('@')[0]] = r.login;
  }
});
afterAll(async () => {
  vi.useRealTimers();
  await app?.close();
});

describe('someone joining', () => {
  it('is listed with what is missing, and whoever manages logins hears', async () => {
    const e = await call<{ id: string }>('hr', 'post', 'hr/employees', { name: 'Tarek Zaki', startDate: `${M1}-10` });
    expect((await alerts('gm', 'EMPLOYEE_JOINED'))[0].data).toMatchObject({ name: 'Tarek Zaki', day: `${M1}-10` });
    const { joining } = await call<Moves>('hr', 'get', 'hr/moves');
    expect(joining.find((j) => j.id === e.id)?.missing).toEqual(['FILE', 'SALARY', 'LOGIN', 'PLACE']);
    await call('youssef', 'get', 'hr/moves', undefined, 403);
  });
});

describe('company property', () => {
  it('is confirmed by whoever holds it, and given back once', async () => {
    await call('hr', 'post', `hr/moves/people/${ids.youssef}/property`, { name: 'Laptop', details: 'SN 123', givenOn: `${M1}-02` });
    expect(await alerts('youssef', 'PROPERTY_GIVEN')).toHaveLength(1);
    const [p] = (await mine('youssef')).property;
    expect(p).toMatchObject({ name: 'Laptop', confirmedAt: null });
    await call('mona', 'post', `hr/me/moves/property/${p.id}/confirm`, undefined, 404);
    expect((await call<EmployeeMoves>('youssef', 'post', `hr/me/moves/property/${p.id}/confirm`)).property[0].confirmedAt).toBeTruthy();
    expect(await code('hr', 'post', `hr/moves/property/${p.id}/back`, { day: `${M1}-01` })).toBe('DATES');
  });
});

describe('letters', () => {
  it('are asked for, printed with the real details, and answered once', async () => {
    const asked = await call<EmployeeMoves>('mona', 'post', 'hr/me/moves/letters', { kind: 'SALARY', language: 'ar', addressedTo: 'CIB' });
    expect(asked.letters[0]).toMatchObject({ status: 'ASKED', dueOn: addDays(`${M1}-02`, 15) });
    expect(await code('mona', 'post', 'hr/me/moves/letters', { kind: 'SALARY', language: 'en' })).toBe('LETTER_WAITING');
    const { letters } = await call<Moves>('hr', 'get', 'hr/moves');
    expect(letters).toMatchObject([{ kind: 'SALARY', addressedTo: 'CIB' }]);
    expect(await call<LetterDetail>('hr', 'get', `hr/moves/letters/${letters[0].id}`)).toMatchObject({ salary: 11_500_00, company: expect.any(String) });
    await call('mona', 'get', `hr/moves/letters/${letters[0].id}`, undefined, 403);
    await call('hr', 'post', `hr/moves/letters/${letters[0].id}/answer`, { ready: false }, 400);
    await call('hr', 'post', `hr/moves/letters/${letters[0].id}/answer`, { ready: true });
    expect(await code('hr', 'post', `hr/moves/letters/${letters[0].id}/answer`, { ready: true })).toBe('LETTER_MOVED');
    expect((await alerts('mona', 'LETTER_READY'))[0].data).toMatchObject({ letter: 'SALARY' });
  });
});

describe('a resignation', () => {
  it('waits for HR, and can be taken back for 10 days after the answer', async () => {
    const gone = `${M2}-28`;
    expect(await code('mona', 'post', 'hr/me/moves/resign', { lastDay: `${M1}-01`, reason: 'Moving abroad' })).toBe('DATES');
    await call('mona', 'post', 'hr/me/moves/resign', { lastDay: gone, reason: 'Moving abroad' });
    expect(await code('mona', 'post', 'hr/me/moves/resign', { lastDay: gone, reason: 'Again' })).toBe('LEAVING_OPEN');
    expect(await alerts('hr', 'RESIGNED')).toHaveLength(1);
    await call('hr', 'post', `hr/moves/people/${ids.mona}/leaving/decide`, { approve: true });
    expect((await alerts('mona', 'RESIGNATION_ACCEPTED'))[0].data).toMatchObject({ day: gone });
    for (const who of ['mahmoud', 'gm', 'finance']) expect(await alerts(who, 'LEAVING_SET')).toHaveLength(1);
    // Time off can't reach past the last day.
    expect(await code('mona', 'post', 'hr/me/leave', { kind: 'UNPAID', from: gone, to: addDays(gone, 3) })).toBe('NOT_WORKING');
    expect((await mine('mona')).leaving).toMatchObject({ withdrawUntil: `${M1}-12`, steps: [] });
    go(`${M1}-13`);
    expect(await code('mona', 'delete', 'hr/me/moves/resign')).toBe('LEAVING_LATE');
    go(`${M1}-12`);
    expect((await call<EmployeeMoves>('mona', 'delete', 'hr/me/moves/resign')).leaving).toBeNull();
    expect(await alerts('mahmoud', 'RESIGNATION_WITHDRAWN')).toHaveLength(1);
  });

  it('counts as accepted when nobody answers in 10 days', async () => {
    await call('rania', 'post', 'hr/me/moves/resign', { lastDay: `${M2}-28`, reason: 'New job' });
    go(addDays(`${M1}-12`, 10));
    await app.get(LeavingReminders).sweep();
    expect((await of('rania')).leaving?.status).toBe('ASKED');
    go(addDays(`${M1}-12`, 11));
    await app.get(LeavingReminders).sweep();
    await app.get(LeavingReminders).sweep();
    expect((await of('rania')).leaving?.status).toBe('ACCEPTED');
    expect(await alerts('rania', 'RESIGNATION_ACCEPTED')).toHaveLength(1);
    await call('hr', 'delete', `hr/moves/people/${ids.rania}/leaving`);
    expect((await of('rania')).leaving).toBeNull();
  });

  it('of someone in HR is answered by the CEO', async () => {
    await call('hr', 'post', 'hr/me/moves/resign', { lastDay: `${M2}-28`, reason: 'New job' });
    expect(await alerts('ceo', 'RESIGNED')).toHaveLength(1);
    expect(await code('hr', 'post', `hr/moves/people/${ids.hr}/leaving/decide`, { approve: true })).toBe('OWN_FILE');
    await call('ceo', 'post', `hr/moves/people/${ids.hr}/leaving/decide`, { approve: false, note: 'Please stay' });
    expect((await mine('hr')).leaving).toMatchObject({ status: 'REFUSED', note: 'Please stay' });
  });
});

describe('the last salary', () => {
  const lastDay = `${M1}-25`;
  let unused = 0;

  it('stops on the last day and pays the unused leave, before the file is even closed', async () => {
    await call('finance', 'put', 'finance/books', { startMonth: M1 });
    await call('ceo', 'put', 'finance/approver', { userId: logins.ceo });
    const accounts = await call<Array<{ id: string; code: string }>>('finance', 'get', 'finance/accounts');
    const acc = (c: string) => accounts.find((x) => x.code === c)!.id;
    await call('hr', 'put', 'hr/payroll/setup', { firstMonth: M1, payDay: 28, bankAccountId: acc('1102'), cashAccountId: acc('1101'), freeMinutes: 60, tax: false, insurance: false, law: null });

    await db.update(employees).set({ startDate: `${Number(M1.slice(0, 4)) - 2}-01-01` }).where(eq(employees.id, ids.youssef));
    await call('hr', 'post', `hr/moves/people/${ids.youssef}/leaving`, { kind: 'AGREED', lastDay, reason: 'Agreed with the manager' });
    const m = await of('youssef');
    expect(step(m, 'PROPERTY')).toEqual({ step: 'PROPERTY', done: false, n: 1 });
    expect(step(m, 'LOGIN').done).toBe(false);
    unused = step(m, 'DAYS').n;
    // Only the part of this year of service that was worked, not the whole year's 21 days.
    const { balance } = await call<OwnLeave>('youssef', 'get', 'hr/me/leave');
    expect(unused).toBeGreaterThan(0);
    expect(unused).toBeLessThan(balance.left * 100);

    go(`${M1}-24`);
    const y = rowOf(await call<Payroll>('hr', 'get', `hr/payroll/${M1}`), 'youssef');
    expect(y.flags[0]).toBe('LAST_PAY');
    expect(line(y, 'SALARY')).toBe(Math.round((10_000_00 * 25) / Number(monthEnd(M1).slice(8))));
    expect(line(y, 'LEAVE_DAYS')).toBe(Math.round((11_500_00 * unused) / 100 / 30));
  });

  it('is fixed once it was sent, and paid once', async () => {
    const p = await call<Payroll>('hr', 'get', `hr/payroll/${M1}`);
    await call('hr', 'post', `hr/payroll/${M1}/send`, { net: p.totals.net, leaveOut: true });
    expect(step(await of('youssef'), 'DAYS').done).toBe(true);
    expect(await code('hr', 'delete', `hr/moves/people/${ids.youssef}/leaving`)).toBe('LEAVING_MOVED');
    await call('ceo', 'post', `hr/payroll/${M1}/decide`, { approve: true, net: p.totals.net });

    // On the last day HR and whoever manages logins are reminded once.
    go(lastDay);
    await app.get(LeavingReminders).sweep();
    await app.get(LeavingReminders).sweep();
    for (const who of ['hr', 'gm']) expect(await alerts(who, 'LEAVING_DUE')).toHaveLength(1);
    expect(await code('hr', 'post', `hr/employees/${ids.youssef}/leave`, { day: lastDay, reason: 'Agreed' })).toBe('LOGIN_ON');
    await call('gm', 'post', `org/users/${logins.youssef}/active`, { active: false, handover: 'MANAGER' });
    expect(await code('hr', 'post', `hr/employees/${ids.youssef}/leave`, { day: addDays(lastDay, -1), reason: 'Agreed' })).toBe('LEAVING_MOVED');
    await call('hr', 'post', `hr/employees/${ids.youssef}/leave`, { day: lastDay, reason: 'Agreed' });
    const { leaving } = await call<Moves>('hr', 'get', 'hr/moves');
    expect(leaving.find((l) => l.employeeId === ids.youssef)?.steps.filter((s) => !s.done).map((s) => s.step)).toEqual(['PROPERTY', 'CERTIFICATE']);

    await call('hr', 'post', `hr/moves/property/${(await of('youssef')).property[0].id}/back`, { day: lastDay, note: 'In good state' });
    const letter = await call<{ id: string }>('hr', 'post', `hr/moves/people/${ids.youssef}/letters`, { kind: 'EXPERIENCE', language: 'en' });
    expect(await call<LetterDetail>('hr', 'post', `hr/moves/letters/${letter.id}/answer`, { ready: true })).toMatchObject({ leftOn: lastDay, salary: null });
    expect((await call<Moves>('hr', 'get', 'hr/moves')).leaving).toEqual([]);

    // An absence on the last day, found after it was paid, has no pay left to come off.
    await db.insert(attendanceDays).values({ companyId: seed.companyId, employeeId: ids.youssef, day: lastDay, status: 'ABSENT', dueIn: '09:00', dueOut: '17:00' });
    go(`${M2}-20`);
    expect(rowOf(await call<Payroll>('hr', 'get', `hr/payroll/${M2}`), 'youssef')).toBeUndefined();
    expect((await call<OwnPay>('hr', 'get', `hr/employees/${ids.youssef}/pay`)).slips).toHaveLength(1);
  });

  it('takes days after the last payroll off what is still paid', async () => {
    // The file is closed late: the whole month was paid, and only the unused leave is left to set against it.
    const [mona] = await db.select().from(employees).where(eq(employees.id, ids.mona));
    await db.update(employees).set({ startDate: `${Number(M1.slice(0, 4)) - 2}-01-01` }).where(eq(employees.id, mona.id));
    await call('hr', 'post', `hr/moves/people/${ids.mona}/leaving`, { kind: 'RESIGNATION', lastDay: monthEnd(M1), reason: 'On paper' });
    await db.insert(attendanceDays).values({ companyId: seed.companyId, employeeId: ids.mona, day: monthEnd(M1), status: 'ABSENT', dueIn: '09:00', dueOut: '17:00' });
    const r = rowOf(await call<Payroll>('hr', 'get', `hr/payroll/${M2}`), 'mona');
    expect(line(r, 'SALARY')).toBe(0);
    expect(line(r, 'LEAVE_DAYS')).toBeGreaterThan(0);
    expect(line(r, 'CORRECTION')).toBe(-Math.round(11_500_00 / 30));
  });

  it('gives nobody their paid days again when they come back', async () => {
    await call('hr', 'post', `hr/employees/${ids.youssef}/come-back`);
    const [{ days }] = (await db.execute(sql`select sum(days)::int as days from leave_adjustments where employee_id = ${ids.youssef}`)).rows;
    expect(days).toBe(-Math.round(unused / 100));
    expect((await of('youssef')).leaving).toBeNull();
    expect(businessDay()).toBe(`${M2}-20`);
    expect(await db.select().from(employees).where(and(eq(employees.id, ids.youssef), sql`left_on is null`))).toHaveLength(1);
  });
});

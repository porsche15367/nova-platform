import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { and, eq, sql } from 'drizzle-orm';
import { nationalIdBirth, validIdNumber, type EmployeeChoice, type EmployeeDetail, type EmployeeFile, type EmployeeItem, type NotificationItem } from '@nova/shared';
import { resetInfra } from './setup';
import { createApp } from '../src/main';
import { seedDemo } from '../src/seed';
import { seedHr } from '../src/demo/hr';
import { addDays, businessDay } from '../src/common/time';
import { DB } from '../src/common/tokens';
import type { Db } from '../src/database/db';
import { auditEvents, employees, memberships, users } from '../src/database/schema';
import { FileReminders } from '../src/hr/file-reminders.service';

let app: INestApplication;
let db: Db;
let seed: { companyId: string; otherCompanyId: string; units: Record<string, string>; users: Record<string, string>; password: string };
const agents: Record<string, ReturnType<typeof request.agent>> = {};

async function as(who: string, password = seed.password) {
  if (!agents[who]) {
    const ag = request.agent(app.getHttpServer());
    await ag.post('/api/auth/login').send({ email: `${who}@nova.test`, password }).expect(200);
    agents[who] = ag;
  }
  return agents[who];
}
const U = (who: string) => seed.users[`${who}@nova.test`];
const fileOf = async (who: string) => (await db.select().from(employees).where(eq(employees.userId, U(who))))[0];
const get = async (id: string, who = 'hr'): Promise<EmployeeDetail> => (await (await as(who)).get(`/api/hr/employees/${id}`).expect(200)).body;
const add = async (extra: object = {}, status = 201) => (await (await as('hr')).post('/api/hr/employees').send({ name: 'Tarek Zaki', ...extra }).expect(status)).body;
const alerts = async (who: string, type: string) => ((await (await as(who)).get('/api/notifications?limit=50').expect(200)).body.items as NotificationItem[]).filter((n) => n.type === type);
const pgError = (q: ReturnType<typeof sql>) => db.execute(q).then(() => 'accepted', (e) => (e.cause ?? e).message as string);
let today = '';

beforeAll(async () => {
  await resetInfra();
  today = businessDay();
  app = await createApp();
  await app.init();
  db = app.get(DB);
  seed = (await seedDemo(db, 'employee-pass-1')) as typeof seed;
  await seedHr(db, 'employee-pass-1');
});
afterAll(async () => {
  await app?.close();
});

describe('ID numbers', () => {
  it('reads the birth date from a national ID, and refuses one that can’t be real', () => {
    expect(nationalIdBirth('29805150123456')).toBe('1998-05-15');
    expect(nationalIdBirth('30102280123456')).toBe('2001-02-28');
    expect(nationalIdBirth('30102300123456')).toBeNull();
    expect(validIdNumber('2980515012345')).toBe(false);
    expect(validIdNumber('A12345678')).toBe(true);
  });
});

describe('who sees employee files', () => {
  it('is HR and the CEO, and nobody else, not even the GM', async () => {
    const { id } = await fileOf('youssef');
    for (const who of ['gm', 'finance', 'youssef', 'omar']) {
      await (await as(who)).get('/api/hr/employees').expect(403);
      await (await as(who)).get(`/api/hr/employees/${id}`).expect(403);
    }
    expect((await get(id, 'ceo')).name).toBe('Youssef Magdy');
  });

  it('gives HR nothing of the sales side', async () => {
    const hr = await as('hr');
    const leads = await hr.get('/api/leads?view=all');
    expect(leads.status === 403 || leads.body.items.length === 0).toBe(true);
    await hr.get('/api/org/people').expect(403);
    await hr.get('/api/finance/books').expect(403);
  });

  it('shows people their own file only, and lets them keep their address up to date', async () => {
    const y = await as('youssef');
    const mine: EmployeeFile = (await y.get('/api/hr/me').expect(200)).body;
    expect(mine).toMatchObject({ name: 'Youssef Magdy', jobTitle: 'Property consultant', salaryNow: { salary: 10_000_00 } });
    expect(mine).not.toHaveProperty('history');
    await y.patch('/api/hr/me').send({ address: '12 Tahrir St', emergencyName: 'Magdy', emergencyPhone: '0100 222 3344', jobTitle: 'CEO' }).expect(200);
    const file = await get(mine.id);
    expect(file).toMatchObject({ address: '12 Tahrir St', emergencyPhone: '0100 222 3344', jobTitle: 'Property consultant' });
    expect(file.history[0]).toMatchObject({ type: 'FILE_CHANGED', by: { name: 'Youssef Magdy' } });
  });

  it('is off in a company without HR, and the CEO has no file', async () => {
    const ceo = await as('ceo');
    await ceo.get('/api/hr/me').expect(404);
    await ceo.put('/api/auth/company').send({ companyId: seed.otherCompanyId });
    const r = await ceo.get('/api/hr/employees');
    await ceo.put('/api/auth/company').send({ companyId: seed.companyId });
    expect(r.status).toBe(403);
  });
});

describe('the file', () => {
  it('says what it still lacks until it is complete', async () => {
    const { id } = await add({ name: 'Mai Fathy' });
    expect((await get(id)).gaps).toEqual(['ID_NUMBER', 'PHONE', 'JOB', 'START', 'CONTRACT', 'SALARY', 'ID_PAPER', 'CONTRACT_PAPER']);
    const hr = await as('hr');
    await hr.patch(`/api/hr/employees/${id}`).send({ idNumber: '2980515 0123456', phone: '0100 555 1234', jobTitle: 'Driver', startDate: today, contractKind: 'PERMANENT' }).expect(200);
    for (const kind of ['ID', 'CONTRACT']) await hr.post(`/api/hr/employees/${id}/papers`).field('kind', kind).attach('file', Buffer.from('%PDF-1.4'), { filename: 'عقد.pdf', contentType: 'application/pdf' }).expect(201);
    const file = await get(id);
    expect(file).toMatchObject({ birthDate: '1998-05-15', idNumber: '29805150123456', gaps: ['SALARY'] });
    expect(file.documents.map((d) => d.fileName)).toEqual(['عقد.pdf', 'عقد.pdf']);
    const { url } = (await hr.get(`/api/hr/employees/${id}/papers/${file.documents[0].id}/url`).expect(200)).body;
    await hr.get(url).expect(200);
    // A colleague can't reach the paper through their own file or the sales attachments.
    const y = await as('youssef');
    await y.get(`/api/hr/me/papers/${file.documents[0].id}/url`).expect(404);
    await y.get(`/api/attachments/${file.documents[0].id}/url`).expect(404);
    const incomplete: EmployeeItem[] = (await hr.get('/api/hr/employees?view=INCOMPLETE&q=Mai').expect(200)).body.items;
    expect(incomplete).toHaveLength(1);
    await hr.delete(`/api/hr/employees/${id}/papers/${file.documents[0].id}`).expect(200);
    expect((await get(id)).gaps).toEqual(['SALARY', 'ID_PAPER']);
  });

  it('refuses a wrong or repeated ID and dates that don’t fit', async () => {
    await add({ name: 'Sameh One', idNumber: '29001010123456' });
    expect((await add({ name: 'Sameh Two', idNumber: '29001010123456' }, 409)).code).toBe('ID_TAKEN');
    expect((await add({ idNumber: '29013010123456' }, 409)).code).toBe('ID_WRONG');
    expect((await add({ startDate: '2027-01-01', contractKind: 'PERMANENT', contractEnd: '2028-01-01' }, 409)).code).toBe('DATES');
    expect((await add({ startDate: '2027-01-01', contractKind: 'FIXED', contractEnd: '2026-12-31' }, 409)).code).toBe('DATES');
    expect((await add({ startDate: '2027-01-01', trialEnd: '2027-04-02' }, 409)).code).toBe('TRIAL');
    await add({ name: 'Good Trial', startDate: '2027-01-01', trialEnd: '2027-04-01' });
  });

  it('numbers people one by one even when two are added together', async () => {
    const made = await Promise.all(['A One', 'B Two', 'C Three', 'D Four'].map((name) => add({ name })));
    const numbers = (await Promise.all(made.map((m) => get(m.id)))).map((e) => e.number);
    expect(new Set(numbers).size).toBe(4);
  });

  it('has one name and phone with the login, whichever page changes them', async () => {
    const e = await fileOf('mona');
    await (await as('gm')).patch(`/api/org/users/${U('mona')}`).send({ name: 'Mona A. Ashraf' }).expect(200);
    expect((await get(e.id)).name).toBe('Mona A. Ashraf');
    await (await as('mona')).patch('/api/profile/me').send({ phone: '0111 222 3333' }).expect(200);
    expect((await get(e.id)).phone).toBe('0111 222 3333');
    await (await as('hr')).patch(`/api/hr/employees/${e.id}`).send({ name: 'Mona Ashraf', phone: '0122 333 4444' }).expect(200);
    const [u] = await db.select().from(users).where(eq(users.id, U('mona')));
    expect(u).toMatchObject({ name: 'Mona Ashraf', phone: '0122 333 4444' });
    const [line] = await db.select().from(auditEvents).where(and(eq(auditEvents.subjectId, U('mona')), eq(auditEvents.type, 'LOGIN_CHANGED'))).orderBy(sql`id desc`).limit(1);
    expect(line.data.changes?.map((c) => c.field)).toEqual(['name', 'phone']);
  });

  it('keeps HR away from the terms of their own file', async () => {
    const mine: EmployeeFile = (await (await as('hr')).get('/api/hr/me').expect(200)).body;
    expect((await (await as('hr')).patch(`/api/hr/employees/${mine.id}`).send({ bankAccount: 'EG380019000500000000263180002' }).expect(409)).body.code).toBe('OWN_FILE');
    await (await as('hr')).patch(`/api/hr/employees/${mine.id}`).send({ address: 'Maadi' }).expect(200);
    await (await as('ceo')).patch(`/api/hr/employees/${mine.id}`).send({ bankAccount: 'EG38 0019 0005 0000 0000 2631 80002' }).expect(200);
    expect((await get(mine.id)).bankAccount).toBe('EG380019000500000000263180002');
  });

  it('never loses its history', async () => {
    expect(await pgError(sql`update employee_events set data = '{}'`)).toContain('append-only');
    expect(await pgError(sql`delete from employee_events`)).toContain('append-only');
  });
});

describe('salaries', () => {
  const ask = async (id: string, extra: object = {}, status = 201, who = 'hr') =>
    (await (await as(who)).post(`/api/hr/employees/${id}/salaries`).send({ salary: 12_000_00, allowances: 0, startsOn: today, ...extra }).expect(status)).body;

  it('are asked for by HR and count only once the CEO approves', async () => {
    const { id } = await fileOf('karim');
    const before = (await get(id)).salaryNow!;
    expect(await ask(id, { reason: 'Good year' })).toEqual({ status: 'PENDING' });
    expect((await ask(id, {}, 409)).code).toBe('SALARY_WAITING');
    const file = await get(id);
    expect(file.salaryNow!.id).toBe(before.id);
    const s = file.salaries.find((x) => x.status === 'PENDING')!;
    expect(await alerts('ceo', 'SALARY_ASKED')).toMatchObject([{ data: { employeeId: id, name: 'Karim Adel' } }]);
    await (await as('hr')).post(`/api/hr/employees/${id}/salaries/${s.id}/decide`).send({ approve: true }).expect(403);
    await (await as('ceo')).post(`/api/hr/employees/${id}/salaries/${s.id}/decide`).send({ approve: true }).expect(201);
    expect((await get(id)).salaryNow).toMatchObject({ id: s.id, salary: 12_000_00, askedBy: { name: 'Yasmin Adel' }, decidedBy: { name: 'Hossam Galal' } });
    expect(await alerts('hr', 'SALARY_APPROVED')).toHaveLength(1);
    expect((await (await as('ceo')).post(`/api/hr/employees/${id}/salaries/${s.id}/decide`).send({ approve: false }).expect(409)).body.code).toBe('SALARY_MOVED');
    expect(await pgError(sql`update employee_salaries set salary = 1 where id = ${s.id}`)).toContain('HR_SALARY_FIXED');
  });

  it('never reach the record the GM reads, or a colleague', async () => {
    const all = JSON.stringify(await db.select().from(auditEvents));
    expect(all).not.toContain('1200000');
    const n = (await alerts('ceo', 'SALARY_ASKED'))[0];
    expect(JSON.stringify(n)).not.toMatch(/12,?000/);
  });

  it('can start later, be rejected with a reason, or be taken back', async () => {
    const { id } = await fileOf('dina');
    await ask(id, { startsOn: addDays(today, 30) }, 201, 'ceo');
    expect(await get(id)).toMatchObject({ salaryNow: { salary: 10_000_00 }, salaryNext: { salary: 12_000_00, status: 'APPROVED' } });
    await ask(id, { salary: 20_000_00 });
    let s = (await get(id)).salaries.find((x) => x.status === 'PENDING')!;
    expect((await (await as('hr')).get('/api/hr/employees?view=SALARY').expect(200)).body.items).toMatchObject([{ id, salaryWaiting: true }]);
    await (await as('ceo')).post(`/api/hr/employees/${id}/salaries/${s.id}/decide`).send({ approve: false, note: 'Too soon' }).expect(201);
    expect(await alerts('hr', 'SALARY_REJECTED')).toMatchObject([{ data: { reason: 'Too soon' } }]);
    await ask(id);
    s = (await get(id)).salaries.find((x) => x.status === 'PENDING')!;
    await (await as('hr')).post(`/api/hr/employees/${id}/salaries/${s.id}/cancel`).expect(201);
    expect((await get(id)).salaries.map((x) => x.status).sort()).toEqual(['APPROVED', 'APPROVED', 'CANCELLED', 'REJECTED']);
    expect((await ask(id, { startsOn: '2001-01-01' }, 409)).code).toBe('SALARY_DATE');
  });
});

describe('the org chart takes only employees', () => {
  const body = () => ({ password: 'first-pass-123', orgUnitId: seed.units.team1, role: 'SALESMAN' });
  const choices = async (q: string): Promise<EmployeeChoice[]> => (await (await as('gm')).get(`/api/hr/employees/choices?q=${encodeURIComponent(q)}`).expect(200)).body;

  it('gives a login to someone with a file, under the name on it', async () => {
    const gm = await as('gm');
    const typed = await gm.post('/api/org/users').send({ ...body(), name: 'Typed In', email: 'typed@nova.test' }).expect(409);
    expect(typed.body.code).toBe('NO_FILE');
    expect(await db.select().from(users).where(eq(users.email, 'typed@nova.test'))).toHaveLength(0);
    const { id } = await add({ name: 'Farida Nabil', phone: '0100 777 8888', jobTitle: 'Property consultant' });
    const [c] = await choices('Farida');
    expect(c).toEqual({ id, name: 'Farida Nabil', jobTitle: 'Property consultant', userId: null, loginOn: false, places: [] });
    const made = await gm.post('/api/org/users').send({ ...body(), employeeId: id, name: 'Ignored', email: 'farida@nova.test' }).expect(201);
    expect(made.body.name).toBe('Farida Nabil');
    const file = await get(id);
    expect(file).toMatchObject({ userId: made.body.id, email: 'farida@nova.test', loginOn: true, places: [{ role: 'SALESMAN', unit: 'Team 1' }] });
    expect(file.history.map((h) => h.type)).toContain('LOGIN_CREATED');
    expect((await gm.post('/api/org/users').send({ ...body(), employeeId: id, email: 'again@nova.test' }).expect(409)).body.code).toBe('HAS_LOGIN');
    expect((await choices('Farida'))[0]).toMatchObject({ loginOn: true, places: [{ role: 'SALESMAN', orgUnitId: seed.units.team1 }] });
  });

  it('refuses a login that belongs to nobody in the company', async () => {
    const [stranger] = await db.insert(users).values({ name: 'Stranger', email: 'stranger@nova.test', passwordHash: 'x' }).returning();
    const place = { userId: stranger.id, companyId: seed.companyId, orgUnitId: seed.units.team1, role: 'SALESMAN' };
    for (const who of ['gm', 'ceo']) expect((await (await as(who)).post('/api/org/memberships').send(place).expect(409)).body.code).toBe('NO_FILE');
  });

  it('opens a file for someone the CEO brings in from another company of the group', async () => {
    const [u] = await db.insert(users).values({ name: 'From Developments', email: 'devs@nova.test', phone: '0109 000 1111', passwordHash: 'x' }).returning();
    await db.insert(memberships).values({ userId: u.id, companyId: seed.otherCompanyId, orgUnitId: seed.units.otherCompanySales, role: 'SALESMAN' });
    await (await as('ceo')).post('/api/org/memberships').send({ userId: u.id, companyId: seed.companyId, orgUnitId: seed.units.team1, role: 'SALESMAN' }).expect(201);
    expect((await db.select().from(employees).where(eq(employees.userId, u.id)))[0]).toMatchObject({ companyId: seed.companyId, name: 'From Developments', phone: '0109 000 1111' });
  });
});

describe('leaving and coming back', () => {
  it('waits for the login to be off, then keeps it off', async () => {
    const e = await fileOf('sherif');
    const [hr, gm] = [await as('hr'), await as('gm')];
    const leave = (day: string, status: number) => hr.post(`/api/hr/employees/${e.id}/leave`).send({ day, reason: 'Resigned' }).expect(status);
    expect((await leave(today, 409)).body.code).toBe('LOGIN_ON');
    await gm.post(`/api/org/users/${U('sherif')}/active`).send({ active: false }).expect(201);
    expect((await leave(addDays(today, 1), 409)).body.code).toBe('DATES');
    await leave(today, 201);
    expect((await hr.get('/api/hr/employees?view=LEFT').expect(200)).body.items).toMatchObject([{ id: e.id, leftOn: today, places: [] }]);
    expect((await gm.post(`/api/org/users/${U('sherif')}/active`).send({ active: true }).expect(409)).body.code).toBe('HAS_LEFT');
    expect((await gm.post('/api/org/memberships').send({ userId: U('sherif'), companyId: seed.companyId, orgUnitId: seed.units.team3, role: 'SALESMAN' }).expect(409)).body.code).toBe('HAS_LEFT');
    expect((await gm.get('/api/hr/employees/choices?q=Sherif').expect(200)).body).toEqual([]);
    await hr.post(`/api/hr/employees/${e.id}/come-back`).expect(201);
    await gm.post(`/api/org/users/${U('sherif')}/active`).send({ active: true }).expect(201);
    expect((await get(e.id)).history.slice(0, 4).map((h) => h.type)).toEqual(['LOGIN_ON', 'CAME_BACK', 'LEFT', 'LOGIN_OFF']);
  });

  it('is never done by HR to themselves', async () => {
    const mine: EmployeeFile = (await (await as('hr')).get('/api/hr/me').expect(200)).body;
    expect((await (await as('hr')).post(`/api/hr/employees/${mine.id}/leave`).send({ day: today, reason: 'Me' }).expect(409)).body.code).toBe('OWN_FILE');
  });
});

describe('dates about to end', () => {
  it('are told to HR once ahead and once on the day', async () => {
    const start = addDays(today, -300);
    const { id } = await add({ name: 'Contract Case', startDate: start, contractKind: 'FIXED', contractEnd: addDays(today, 20) });
    const at = (day: string) => app.get(FileReminders).sweep(new Date(`${day}T12:00:00Z`));
    const mine = async () => (await alerts('hr', 'CONTRACT_ENDING')).filter((n) => n.data.employeeId === id).length;
    await app.get(FileReminders).sweep(new Date(`${today}T02:00:00Z`));
    expect(await mine(), 'not before the morning').toBe(0);
    await Promise.all([at(today), at(today)]);
    expect(await mine()).toBe(1);
    await at(addDays(today, 5));
    expect(await mine()).toBe(1);
    await at(addDays(today, 20));
    await at(addDays(today, 21));
    expect(await mine()).toBe(2);
    // A renewed contract is a new date.
    await (await as('hr')).patch(`/api/hr/employees/${id}`).send({ contractEnd: addDays(today, 385) }).expect(200);
    await at(addDays(today, 360));
    expect(await mine()).toBe(3);
  });
});

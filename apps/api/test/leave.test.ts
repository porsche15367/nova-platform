import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { eq } from 'drizzle-orm';
import { serviceYear, yearlyDays, type AttendanceBoard, type AssignableTarget, type LeaveToDecide, type NotificationItem, type OwnLeave } from '@nova/shared';
import { resetInfra } from './setup';
import { createApp } from '../src/main';
import { seedDemo } from '../src/seed';
import { seedHr } from '../src/demo/hr';
import { addDays, businessDay } from '../src/common/time';
import { DB } from '../src/common/tokens';
import type { Db } from '../src/database/db';
import { clients, employees, leads, users } from '../src/database/schema';
import { AttendanceClock } from '../src/hr/attendance-clock.service';

let app: INestApplication;
let db: Db;
let seed: { companyId: string; units: Record<string, string>; users: Record<string, string>; password: string };
const agents: Record<string, ReturnType<typeof request.agent>> = {};
async function as(who: string) {
  if (!agents[who]) {
    const ag = request.agent(app.getHttpServer());
    await ag.post('/api/auth/login').send({ email: `${who}@nova.test`, password: seed.password }).expect(200);
    agents[who] = ag;
  }
  return agents[who];
}
const U = (who: string) => seed.users[`${who}@nova.test`];
const ids: Record<string, string> = {};
const names: Record<string, string> = {};

/** The nearest Sunday to come: the first working day of these tests. */
let sun = '';
const at = (day: string, time: string) => {
  const guess = new Date(`${day}T${time}:00Z`);
  const shown = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Africa/Cairo', dateStyle: 'short', timeStyle: 'medium' }).format(guess);
  return new Date(guess.getTime() - (new Date(`${shown.replace(' ', 'T')}Z`).getTime() - guess.getTime()));
};
const d = (n: number) => addDays(sun, n);
const go = (day: string, time: string) => {
  vi.setSystemTime(at(day, time));
  // Logins last a week, so near its end everyone signs in again.
  if (day === d(8)) for (const k of Object.keys(agents)) delete agents[k];
};
const inside = { lat: 30.0444, lng: 31.2357, accuracy: 15 };

const ask = async (who: string, b: object, status = 201) => (await (await as(who)).post('/api/hr/me/leave').send(b).expect(status)).body;
const decide = async (who: string, id: string, b: object, status = 201) => (await (await as(who)).post(`/api/hr/leave/${id}/decide`).send(b).expect(status)).body;
const own = async (who: string): Promise<OwnLeave> => (await (await as(who)).get('/api/hr/me/leave').expect(200)).body;
const waiting = async (who: string): Promise<LeaveToDecide[]> => (await (await as(who)).get('/api/hr/leave/waiting').expect(200)).body;
const line = async (who: string, day: string) => ((await (await as('hr')).get(`/api/hr/attendance?day=${day}`).expect(200)).body as AttendanceBoard).items.find((x) => x.name === names[who])!;
const alerts = async (who: string, type: string) => ((await (await as(who)).get('/api/notifications?limit=100').expect(200)).body.items as NotificationItem[]).filter((n) => n.type === type);
const start = (who: string, startDate: string | null) => db.update(employees).set({ startDate }).where(eq(employees.id, ids[who]));

beforeAll(async () => {
  await resetInfra();
  let day = addDays(businessDay(), 1);
  while (new Date(`${day}T00:00:00Z`).getUTCDay() !== 0) day = addDays(day, 1);
  sun = day;
  vi.useFakeTimers({ toFake: ['Date'] });
  go(d(-1), '20:00');
  app = await createApp();
  await app.init();
  db = app.get(DB);
  seed = (await seedDemo(db, 'leave-pass-1')) as typeof seed;
  await seedHr(db, 'leave-pass-1');
  for (const r of await db.select({ email: users.email, name: users.name, id: employees.id }).from(users).innerJoin(employees, eq(employees.userId, users.id))) {
    ids[r.email.split('@')[0]] = r.id;
    names[r.email.split('@')[0]] = r.name;
  }
  // Two years of work for everyone, so nobody's balance depends on the day the tests run.
  await db.update(employees).set({ startDate: addDays(sun, -800) });
  const hr = await as('hr');
  await hr.post('/api/hr/attendance/places').send({ name: 'Main office', lat: inside.lat, lng: inside.lng, radius: 80 }).expect(201);
  await hr.put('/api/hr/attendance/setup').send({ workDays: [0, 1, 2, 3, 4], startsAt: '09:00', endsAt: '17:00', grace: 15, since: sun }).expect(200);
});
afterAll(async () => {
  vi.useRealTimers();
  await app?.close();
});

describe('the law', () => {
  it('counts years of service and their days', () => {
    expect(serviceYear('2024-03-10', '2025-03-09')).toEqual({ n: 0, from: '2024-03-10', next: '2025-03-10' });
    expect(serviceYear('2024-03-10', '2025-03-10').n).toBe(1);
    expect(serviceYear('2024-02-29', '2025-02-28').n).toBe(0);
    expect(yearlyDays('2024-03-10', 0, null, null)).toBe(15);
    expect(yearlyDays('2024-03-10', 1, null, null)).toBe(21);
    expect(yearlyDays('2014-03-10', 10, null, null)).toBe(30);
    expect(yearlyDays('2024-03-10', 1, '1970-01-01', null)).toBe(30);
    expect(yearlyDays('2024-03-10', 0, null, 25)).toBe(25);
  });
});

describe('asking for time off', () => {
  let id = '';

  it('goes to the team leader, then HR, and counts working days only', async () => {
    const b = { kind: 'ANNUAL', from: d(3), to: d(8), reason: 'Family trip' };
    expect((await (await as('youssef')).get(`/api/hr/me/leave/preview?kind=ANNUAL&from=${d(3)}&to=${d(8)}`).expect(200)).body).toMatchObject({ days: 4, left: 17, meetings: 0 });
    id = (await ask('youssef', b)).id;
    expect((await own('youssef')).balance).toMatchObject({ year: { days: 21 }, waiting: 4, used: 0, left: 17 });
    expect((await ask('youssef', { kind: 'SICK', from: d(4), to: d(4) }, 409)).code).toBe('LEAVE_OVERLAP');
    const list = await waiting('mahmoud');
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ days: 4, final: false, preview: { left: 17 } });
    expect(await waiting('hady')).toHaveLength(0);
    expect(await alerts('mahmoud', 'LEAVE_ASKED')).toHaveLength(1);
    await decide('hady', id, { approve: true }, 404);
    await (await as('youssef')).post(`/api/hr/leave/${id}/decide`).send({ approve: true }).expect(403);
    await decide('mahmoud', id, { approve: true });
    await decide('mahmoud', id, { approve: true }, 409);
    expect(await waiting('mahmoud')).toHaveLength(0);
    expect(await alerts('hr', 'LEAVE_ASKED')).toHaveLength(1);
    await decide('hr', id, { approve: true });
    expect((await own('youssef')).balance).toMatchObject({ waiting: 0, used: 4, left: 17 });
    expect(await alerts('youssef', 'LEAVE_APPROVED')).toHaveLength(1);
  });

  it('shows whoever decides what else is going on in those days', async () => {
    const [c] = await db.insert(clients).values({ companyId: seed.companyId, name: 'Hala Fathy', phone: '+201090000099', phoneDisplay: '01090000099' }).returning();
    const [l] = await db.insert(leads).values({ companyId: seed.companyId, clientId: c.id, source: 'FACEBOOK', stage: 'SALESMAN', holderUserId: U('mona'), salesmanId: U('mona'), teamId: seed.units.team3 }).returning();
    await (await as('mona')).post(`/api/leads/${l.id}/actions`).send({ action: 'MEETING', meetingAt: at(d(4), '12:00').toISOString(), meetingPlace: 'SITE' }).expect(201);
    const { id: other } = await ask('mona', { kind: 'ANNUAL', from: d(4), to: d(4) });
    const [r] = await waiting('mahmoud');
    expect(r.preview).toMatchObject({ meetings: 1, alsoOff: [names.youssef] });
    await decide('mahmoud', other, { approve: false, note: 'Youssef is off too' });
    expect(await alerts('mona', 'LEAVE_REJECTED')).toHaveLength(1);
    expect((await own('mona')).balance.left).toBe(21);
  });

  it('puts the leave on the attendance, with no check-in asked and no absence', async () => {
    go(d(3), '09:20');
    const y = await as('youssef');
    const t = (await y.get('/api/hr/me/attendance/today').expect(200)).body;
    expect(t).toMatchObject({ due: null, day: { state: 'LEAVE', leave: 'ANNUAL' } });
    await app.get(AttendanceClock).sweep();
    expect(await alerts('youssef', 'CHECK_IN_REMINDER')).toHaveLength(0);
    expect(await alerts('mona', 'CHECK_IN_REMINDER')).toHaveLength(1);
    go(d(4), '10:00');
    await app.get(AttendanceClock).sweep();
    expect((await line('youssef', d(3))).state).toBe('LEAVE');
    expect((await line('mona', d(3))).state).toBe('ABSENT');
    // The weekend inside the leave is still the weekend.
    expect((await line('youssef', d(5))).state).toBe('OFF');
  });

  it('keeps new clients away from whoever is on leave', async () => {
    const [c] = await db.insert(clients).values({ companyId: seed.companyId, name: 'Adel Nour', phone: '+201090000098', phoneDisplay: '01090000098' }).returning();
    const [l] = await db.insert(leads).values({ companyId: seed.companyId, clientId: c.id, source: 'FACEBOOK', stage: 'TEAM_LEADER', holderUserId: U('mahmoud'), teamLeaderId: U('mahmoud'), teamId: seed.units.team3 }).returning();
    const targets: AssignableTarget[] = (await (await as('mahmoud')).get(`/api/leads/${l.id}/targets`).expect(200)).body;
    expect(targets.at(-1)).toMatchObject({ id: U('youssef'), awayUntil: d(8) });
    expect(targets[0].awayUntil).toBeNull();
  });

  it('can be ended early by HR, and the days after it are working days again', async () => {
    go(d(8), '12:00');
    await app.get(AttendanceClock).sweep();
    await (await as('hr')).post(`/api/hr/leave/${id}/cut`).send({ lastDay: d(4), note: 'Needed at the office' }).expect(201);
    expect((await line('youssef', d(7))).state).toBe('ABSENT');
    expect((await line('youssef', d(4))).state).toBe('LEAVE');
    expect((await own('youssef')).balance).toMatchObject({ used: 2, left: 19 });
    expect(await alerts('youssef', 'LEAVE_CHANGED')).toHaveLength(1);
  });
});

describe('the rules', () => {
  it('follow the kind of leave', async () => {
    const [a, b] = [d(14), d(15)];
    expect((await ask('karim', { kind: 'ANNUAL', from: d(1), to: d(1) }, 409)).code).toBe('LEAVE_PAST');
    expect((await ask('karim', { kind: 'ANNUAL', from: d(12), to: d(13) }, 409)).code).toBe('LEAVE_NO_DAYS');
    expect((await ask('karim', { kind: 'CASUAL', from: a, to: d(16) }, 409)).code).toBe('LEAVE_CASUAL_ONCE');
    expect((await ask('karim', { kind: 'ANNUAL', from: a, to: d(60) }, 409)).code).toBe('LEAVE_BALANCE');
    expect((await ask('karim', { kind: 'OTHER', from: a, to: b }, 409)).code).toBe('LEAVE_REASON');
    expect((await ask('karim', { kind: 'HAJJ', from: a, to: b }, 409)).code).toBe('LEAVE_HAJJ');
    expect((await ask('karim', { kind: 'PATERNITY', from: a, to: b }, 409)).code).toBe('LEAVE_LIMIT');
    expect((await ask('karim', { kind: 'HOURS', from: a, to: a }, 409)).code).toBe('LEAVE_DATES');
    await start('karim', addDays(d(8), -60));
    expect((await ask('karim', { kind: 'ANNUAL', from: a, to: a }, 409)).code).toBe('LEAVE_EARLY');
    await ask('karim', { kind: 'CASUAL', from: a, to: b });
    expect((await own('karim')).balance).toMatchObject({ casualLeft: 5, left: 13 });
    await start('karim', null);
    expect((await ask('karim', { kind: 'ANNUAL', from: d(21), to: d(21) }, 409)).code).toBe('LEAVE_NO_START');
    await start('karim', d(-800));
  });

  it('let someone take back what is not decided, or has not started', async () => {
    const { id } = await ask('hana', { kind: 'ANNUAL', from: d(15), to: d(16) });
    await (await as('youssef')).post(`/api/hr/me/leave/${id}/cancel`).expect(404);
    await decide('hr', id, { approve: true });
    await (await as('hana')).post(`/api/hr/me/leave/${id}/cancel`).expect(201);
    await (await as('hana')).post(`/api/hr/me/leave/${id}/cancel`).expect(409);
    expect((await own('hana')).balance.left).toBe(21);
  });

  it('send HR’s own request to the GM and the CEO, never to HR', async () => {
    const { id } = await ask('hr', { kind: 'ANNUAL', from: d(15), to: d(15) });
    expect((await waiting('hr')).some((r) => r.id === id)).toBe(false);
    expect((await decide('hr', id, { approve: true }, 409)).code).toBe('OWN_FILE');
    await decide('gm', id, { approve: true });
    expect(await alerts('ceo', 'LEAVE_ASKED')).toHaveLength(1);
    await decide('ceo', id, { approve: true });
    expect((await own('hr')).balance.used).toBe(1);
  });

  it('ask the next one up when the manager is on leave', async () => {
    await (await as('hr')).post(`/api/hr/leave/employees/${ids.mahmoud}`).send({ kind: 'ANNUAL', from: d(8), to: d(9) }).expect(201);
    const { id } = await ask('mona', { kind: 'CASUAL', from: d(9), to: d(9) });
    expect((await own('mona')).items.find((r) => r.id === id)!.manager!.name).toBe(names.omar);
  });
});

describe('after the fact', () => {
  it('a sick day clears the absence, with its pay set by HR and its paper kept from the managers', async () => {
    const m = await as('mona');
    expect((await line('mona', d(3))).state).toBe('ABSENT');
    const { id } = await ask('mona', { kind: 'SICK', from: d(3), to: d(3), reason: 'Fever' });
    await m.post(`/api/hr/me/leave/${id}/paper`).attach('file', Buffer.from('%PDF-1.4'), { filename: 'note.pdf', contentType: 'application/pdf' }).expect(201);
    await (await as('omar')).get(`/api/hr/leave/${id}/paper/url`).expect(403);
    await (await as('hr')).get(`/api/hr/leave/${id}/paper/url`).expect(200);
    await decide('hr', id, { approve: true, pay: 75 });
    expect(await line('mona', d(3))).toMatchObject({ state: 'LEAVE', leave: 'SICK' });
    expect((await own('mona')).items.find((r) => r.id === id)).toMatchObject({ pay: 75, paper: 'note.pdf' });
  });

  it('a permission moves the hours of the day', async () => {
    go(d(9), '11:05');
    const day = (await (await as('karim')).post('/api/hr/me/attendance/in').send(inside).expect(201)).body.day;
    expect(day).toMatchObject({ state: 'LATE', late: 125 });
    const { id } = await ask('karim', { kind: 'HOURS', from: d(9), to: d(9), startsAt: '09:00', endsAt: '11:00', reason: 'Bank' });
    await decide('hr', id, { approve: true });
    expect(await line('karim', d(9))).toMatchObject({ state: 'PRESENT', late: 0, dueIn: '11:00', leave: 'HOURS' });
    await (await as('hr')).post(`/api/hr/leave/${id}/cut`).send({ lastDay: null, note: 'Not agreed' }).expect(201);
    expect(await line('karim', d(9))).toMatchObject({ state: 'LATE', late: 125 });
  });

  it('a holiday gives the day back, and leaving the company ends what was asked', async () => {
    const hr = await as('hr');
    const { id } = await ask('rania', { kind: 'ANNUAL', from: d(21), to: d(25) });
    await decide('hr', id, { approve: true });
    expect((await own('rania')).balance.used).toBe(5);
    await hr.post('/api/hr/attendance/holidays').send({ day: d(22), name: 'National day' }).expect(201);
    expect((await own('rania')).balance.used).toBe(4);
    await (await as('gm')).post(`/api/org/users/${U('rania')}/active`).send({ active: false }).expect(201);
    await hr.post(`/api/hr/employees/${ids.rania}/leave`).send({ day: d(9), reason: 'Resigned' }).expect(201);
    const after = (await hr.get(`/api/hr/leave/employees/${ids.rania}`).expect(200)).body;
    expect(after.items[0]).toMatchObject({ status: 'CANCELLED' });
  });

  it('HR corrects a balance, but not their own', async () => {
    const hr = await as('hr');
    await hr.post(`/api/hr/leave/employees/${ids.hana}/adjust`).send({ days: -6, reason: 'Taken before Nova' }).expect(201);
    expect((await own('hana')).balance.left).toBe(15);
    await hr.put(`/api/hr/leave/employees/${ids.hana}/days`).send({ days: 25 }).expect(200);
    expect((await own('hana')).balance.left).toBe(19);
    expect((await hr.post(`/api/hr/leave/employees/${ids.hr}/adjust`).send({ days: 5, reason: 'For me' }).expect(409)).body.code).toBe('OWN_FILE');
    await (await as('gm')).get(`/api/hr/leave/employees/${ids.hana}`).expect(403);
    const team = (await (await as('omar')).get('/api/hr/leave').expect(200)).body;
    expect(team.every((r: { reason: string | null }) => r.reason === null)).toBe(true);
  });
});

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { and, eq } from 'drizzle-orm';
import { lateAndEarly, metersBetween, parsePoint, type AttendanceBoard, type AttendanceMonth, type AttendanceToday, type NotificationItem } from '@nova/shared';
import { resetInfra } from './setup';
import { createApp } from '../src/main';
import { seedDemo } from '../src/seed';
import { seedHr } from '../src/demo/hr';
import { addDays, businessDay } from '../src/common/time';
import { DB } from '../src/common/tokens';
import type { Db } from '../src/database/db';
import { attendanceDays, clients, employees, leads, users } from '../src/database/schema';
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
const idOf = async (who: string) => (await db.select({ id: employees.id }).from(employees).innerJoin(users, eq(users.id, employees.userId)).where(eq(users.email, `${who}@nova.test`)))[0].id;

/** The nearest Monday to come, so the days in these tests are always the same days of the week. */
let mon = '';
const at = (day: string, time: string) => {
  const guess = new Date(`${day}T${time}:00Z`);
  const shown = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Africa/Cairo', dateStyle: 'short', timeStyle: 'medium' }).format(guess);
  return new Date(guess.getTime() - (new Date(`${shown.replace(' ', 'T')}Z`).getTime() - guess.getTime()));
};
const go = (day: string, time: string) => vi.setSystemTime(at(day, time));

const OFFICE = { lat: 30.0444, lng: 31.2357 };
const inside = { lat: 30.0446, lng: 31.2358, accuracy: 15, device: 'phone-a' };
const away = { lat: 30.02, lng: 31.49, accuracy: 15, device: 'phone-b' };
const check = async (who: string, way: 'in' | 'out', where: object, status = 201) => (await (await as(who)).post(`/api/hr/me/attendance/${way}`).send(where).expect(status)).body;
const today = async (who: string): Promise<AttendanceToday> => (await (await as(who)).get('/api/hr/me/attendance/today').expect(200)).body;
const board = async (who: string, day: string): Promise<AttendanceBoard> => (await (await as(who)).get(`/api/hr/attendance?day=${day}`).expect(200)).body;
const line = async (who: string, day: string) => (await board('hr', day)).items.find((x) => x.name === names[who])!;
const alerts = async (who: string, type: string) => ((await (await as(who)).get('/api/notifications?limit=100').expect(200)).body.items as NotificationItem[]).filter((n) => n.type === type);
const names: Record<string, string> = {};

/** A client held by a salesman, with a meeting booked through the app. */
let phones = 0;
async function meeting(who: string, when: Date, place = 'SITE') {
  const [c] = await db.insert(clients).values({ companyId: seed.companyId, name: 'Hala Fathy', phone: `+2010900000${10 + phones}`, phoneDisplay: `010900000${10 + phones++}` } as typeof clients.$inferInsert).returning();
  const [l] = await db.insert(leads).values({ companyId: seed.companyId, clientId: c.id, source: 'FACEBOOK', stage: 'SALESMAN', holderUserId: U(who), salesmanId: U(who), teamId: seed.units.team1 } as typeof leads.$inferInsert).returning();
  await (await as(who)).post(`/api/leads/${l.id}/actions`).send({ action: 'MEETING', meetingAt: when.toISOString(), meetingPlace: place }).expect(201);
  return l.id;
}

beforeAll(async () => {
  await resetInfra();
  let d = addDays(businessDay(), 1);
  while (new Date(`${d}T00:00:00Z`).getUTCDay() !== 1) d = addDays(d, 1);
  mon = d;
  vi.useFakeTimers({ toFake: ['Date'] });
  go(mon, '07:00');
  app = await createApp();
  await app.init();
  db = app.get(DB);
  seed = (await seedDemo(db, 'attendance-pass-1')) as typeof seed;
  await seedHr(db, 'attendance-pass-1');
  for (const u of await db.select().from(users)) names[u.email.split('@')[0]] = u.name;
});
afterAll(async () => {
  vi.useRealTimers();
  await app?.close();
});

describe('the sums', () => {
  it('measures distance, reads a pasted point, and counts late and early', () => {
    expect(metersBetween(OFFICE, { lat: 30.0454, lng: 31.2357 })).toBe(111);
    expect(parsePoint('30.0444, 31.2357')).toEqual(OFFICE);
    expect(parsePoint('Nasr City')).toBeNull();
    const h = { dueIn: '09:00', dueOut: '17:00', grace: 15 };
    expect(lateAndEarly(h, '09:15', '17:30', false)).toEqual({ late: 0, early: 0 });
    expect(lateAndEarly(h, '09:16', '16:30', false)).toEqual({ late: 16, early: 30 });
    expect(lateAndEarly(h, '11:00', null, true)).toEqual({ late: 0, early: 0 });
    expect(lateAndEarly({ dueIn: null, dueOut: null, grace: 0 }, '11:00', '12:00', false)).toEqual({ late: 0, early: 0 });
  });
});

describe('setting it up', () => {
  it('marks nobody until HR sets an office and the hours', async () => {
    expect((await today('youssef')).ready).toBe(false);
    expect((await check('youssef', 'in', inside, 409)).code).toBe('NOT_READY');
    const hr = await as('hr');
    const rules = { workDays: [0, 1, 2, 3, 4], startsAt: '09:00', endsAt: '17:00', grace: 15, since: addDays(mon, -20) };
    expect((await hr.put('/api/hr/attendance/setup').send(rules).expect(409)).body.code).toBe('NEEDS_PLACE');
    await hr.post('/api/hr/attendance/places').send({ name: 'Main office', ...OFFICE, radius: 5 }).expect(400);
    await hr.post('/api/hr/attendance/places').send({ name: 'Main office', ...OFFICE, radius: 80 }).expect(201);
    const set = (await hr.put('/api/hr/attendance/setup').send(rules).expect(200)).body;
    // Never starts in the past.
    expect(set.rules).toMatchObject({ startsAt: '09:00', since: mon });
    await hr.delete(`/api/hr/attendance/places/${set.places[0].id}`).expect(409);
  });

  it('is for HR and the CEO', async () => {
    for (const who of ['gm', 'finance', 'youssef', 'omar']) {
      await (await as(who)).get('/api/hr/attendance/setup').expect(403);
      await (await as(who)).get('/api/hr/attendance/fixes').expect(403);
      await (await as(who)).get(`/api/hr/attendance/employees/${await idOf('mona')}`).expect(403);
    }
    await (await as('youssef')).get('/api/hr/attendance').expect(403);
  });
});

describe('checking in', () => {
  it('works inside the office only', async () => {
    go(mon, '09:10');
    const far = await check('youssef', 'in', { ...inside, lat: 30.06 }, 409);
    expect(far).toMatchObject({ code: 'FAR', office: 'Main office' });
    expect(far.meters).toBeGreaterThan(1500);
    expect((await check('youssef', 'in', { ...inside, accuracy: 2000 }, 409)).code).toBe('VAGUE');
    expect((await check('youssef', 'out', inside, 409)).code).toBe('NOT_IN');
    expect((await today('youssef')).due).toBe('IN');
    const t: AttendanceToday = await check('youssef', 'in', inside);
    expect(t.day).toMatchObject({ state: 'PRESENT', checkIn: '09:10', inAt: 'OFFICE', late: 0 });
    expect(t.due).toBeNull();
    expect((await check('youssef', 'in', inside, 409)).code).toBe('ALREADY_IN');
  });

  it('is late after the grace, counted from the start of work', async () => {
    go(mon, '09:40');
    expect((await check('mona', 'in', inside)).day).toMatchObject({ state: 'LATE', late: 40 });
  });

  it('is allowed away on a day with a client meeting outside, and not for one at the office', async () => {
    go(mon, '09:05');
    await meeting('karim', at(mon, '13:00'), 'OFFICE');
    await check('karim', 'in', away, 409);
    await meeting('karim', at(mon, '14:00'));
    expect((await today('karim')).away).toMatchObject({ client: 'Hala Fathy' });
    const t: AttendanceToday = await check('karim', 'in', away);
    expect(t.day).toMatchObject({ state: 'PRESENT', inAt: 'MEETING', meeting: { client: 'Hala Fathy' } });
    const r = await line('karim', mon);
    expect(r.proof).toMatchObject({ office: null, in: { lat: away.lat, lng: away.lng } });
  });

  it('shows HR when one phone checked in for two people, and never keeps where someone in the office stood', async () => {
    const r = await line('mona', mon);
    expect(r.proof).toMatchObject({ office: 'Main office', in: null, sharedWith: [names.youssef] });
  });

  it('counts leaving early, and lets the last check-out of the day count', async () => {
    go(mon, '15:00');
    expect((await check('youssef', 'out', inside)).day).toMatchObject({ checkOut: '15:00', early: 120 });
    go(mon, '17:05');
    expect((await today('mona')).due).toBe('OUT');
    expect((await check('youssef', 'out', inside)).day).toMatchObject({ checkOut: '17:05', early: 0 });
    await check('mona', 'out', { ...inside, lat: 30.06 }, 409);
  });
});

describe('who sees whose day', () => {
  it('shows managers their own people without where they were, and HR everyone', async () => {
    const team = await board('mahmoud', mon);
    expect(team.items.map((x) => x.name)).toContain(names.youssef);
    expect(team.items.every((x) => x.proof === null)).toBe(true);
    const all = await board('hr', mon);
    expect(team.items.length).toBeLessThan(all.items.length);
    expect(team.items.map((x) => x.name)).not.toContain(names.mahmoud);
    expect((await board('gm', mon)).items.length).toBe(all.items.length);
  });
});

describe('the end of the day', () => {
  const tue = () => addDays(mon, 1);

  it('reminds people once, at the end of the grace and after work, and leaves alone who is at a morning meeting', async () => {
    go(mon, '18:00');
    await meeting('karim', at(tue(), '08:30'));
    const clock = app.get(AttendanceClock);
    go(tue(), '09:14');
    await clock.sweep();
    expect(await alerts('youssef', 'CHECK_IN_REMINDER')).toHaveLength(0);
    go(tue(), '09:16');
    await clock.sweep();
    await clock.sweep();
    expect(await alerts('youssef', 'CHECK_IN_REMINDER')).toHaveLength(1);
    expect(await alerts('karim', 'CHECK_IN_REMINDER')).toHaveLength(0);
    expect((await today('karim')).day).toMatchObject({ state: 'EXCUSED' });
    await check('mona', 'in', inside);
    go(tue(), '17:31');
    await clock.sweep();
    await clock.sweep();
    expect(await alerts('mona', 'CHECK_OUT_REMINDER')).toHaveLength(1);
  });

  it('is not late when they come to the office after the morning meeting', async () => {
    go(tue(), '18:00');
    await meeting('youssef', at(addDays(mon, 2), '09:00'));
    go(addDays(mon, 2), '11:30');
    expect((await check('youssef', 'in', inside)).day).toMatchObject({ state: 'PRESENT', late: 0, inAt: 'OFFICE', meeting: { client: 'Hala Fathy' } });
  });

  it('writes down who was absent, and excuses a morning meeting', async () => {
    await app.get(AttendanceClock).sweep();
    await app.get(AttendanceClock).sweep();
    expect(await line('youssef', tue())).toMatchObject({ state: 'ABSENT' });
    expect(await line('karim', tue())).toMatchObject({ state: 'EXCUSED', meeting: { client: 'Hala Fathy' } });
    const m: AttendanceMonth = (await (await as('youssef')).get(`/api/hr/me/attendance?month=${tue().slice(0, 7)}`).expect(200)).body;
    expect(m.sums.absent).toBeGreaterThan(0);
  });

  it('does not count a meeting that was moved before its time', async () => {
    const thu = addDays(mon, 3);
    go(addDays(mon, 2), '18:00');
    const id = await meeting('karim', at(thu, '08:30'));
    go(addDays(mon, 2), '18:10');
    await (await as('karim')).post(`/api/leads/${id}/actions`).send({ action: 'CALL_BACK', callbackAt: at(addDays(mon, 7), '12:00').toISOString() }).expect(201);
    go(thu, '08:50');
    expect((await today('karim')).day.state).toBe('NOT_YET');
    expect((await today('karim')).away).toBeNull();
  });

  it('expects nobody on a day off or a holiday, and a holiday added later clears the absences', async () => {
    const [thu, fri, sun] = [3, 4, 6].map((n) => addDays(mon, n));
    go(fri, '12:00');
    await app.get(AttendanceClock).sweep();
    expect((await today('youssef')).day.state).toBe('OFF');
    expect((await check('youssef', 'in', inside)).day).toMatchObject({ state: 'PRESENT', late: 0, dueIn: null });
    expect((await line('mona', thu)).state).toBe('ABSENT');
    const hr = await as('hr');
    await hr.post('/api/hr/attendance/holidays').send({ day: thu, name: 'National day' }).expect(201);
    expect(await line('mona', thu)).toMatchObject({ state: 'OFF', holiday: 'National day' });
    expect((await hr.post('/api/hr/attendance/holidays').send({ day: thu, name: 'Again' }).expect(409)).body.code).toBe('HOLIDAY_TAKEN');
    expect((await hr.delete(`/api/hr/attendance/holidays/${thu}`).expect(409)).body.code).toBe('FIX_DAY');
    await hr.post('/api/hr/attendance/holidays').send({ day: sun, name: 'Mistake' }).expect(201);
    await hr.delete(`/api/hr/attendance/holidays/${sun}`).expect(200);
  });
});

describe('corrections', () => {
  const tue = () => addDays(mon, 1);

  it('are asked by the employee and decided by HR', async () => {
    const y = await as('youssef');
    const ask = { day: tue(), checkIn: '09:00', checkOut: '17:00', reason: 'My phone was off' };
    expect((await y.post('/api/hr/me/attendance/fixes').send({ ...ask, checkOut: '08:00' }).expect(409)).body.code).toBe('FIX_TIMES');
    expect((await y.post('/api/hr/me/attendance/fixes').send({ ...ask, day: addDays(mon, 9) }).expect(409)).body.code).toBe('FIX_DAY');
    expect((await y.post('/api/hr/me/attendance/fixes').send({ ...ask, day: addDays(mon, -1) }).expect(409)).body.code).toBe('FIX_DAY');
    const { id } = (await y.post('/api/hr/me/attendance/fixes').send(ask).expect(201)).body;
    expect((await y.post('/api/hr/me/attendance/fixes').send(ask).expect(409)).body.code).toBe('FIX_WAITING');
    await y.post(`/api/hr/attendance/fixes/${id}/decide`).send({ approve: true }).expect(403);
    expect(await alerts('hr', 'FIX_ASKED')).toHaveLength(1);
    const hr = await as('hr');
    await hr.post(`/api/hr/attendance/fixes/${id}/decide`).send({ approve: true }).expect(201);
    expect((await hr.post(`/api/hr/attendance/fixes/${id}/decide`).send({ approve: false }).expect(409)).body.code).toBe('FIX_MOVED');
    expect(await line('youssef', tue())).toMatchObject({ state: 'PRESENT', checkIn: '09:00', checkOut: '17:00', inAt: 'HR', fix: { by: names.hr, reason: 'My phone was off' } });
    expect(await alerts('youssef', 'FIX_APPROVED')).toHaveLength(1);
  });

  it('of HR’s own days are for the CEO', async () => {
    const hr = await as('hr');
    const own = await idOf('hr');
    expect((await hr.put(`/api/hr/attendance/employees/${own}/days/${tue()}`).send({ status: 'PRESENT', checkIn: '09:00', checkOut: '17:00', reason: 'I was here' }).expect(409)).body.code).toBe('OWN_FILE');
    const { id } = (await hr.post('/api/hr/me/attendance/fixes').send({ day: tue(), checkIn: '09:00', checkOut: null, reason: 'I was here' }).expect(201)).body;
    expect((await hr.post(`/api/hr/attendance/fixes/${id}/decide`).send({ approve: true }).expect(409)).body.code).toBe('OWN_FILE');
    expect(await alerts('ceo', 'FIX_ASKED')).toHaveLength(1);
    await (await as('ceo')).post(`/api/hr/attendance/fixes/${id}/decide`).send({ approve: false, note: 'Not in the camera' }).expect(201);
    expect(await line('hr', tue())).toMatchObject({ state: 'ABSENT' });
  });

  it('by HR are told to the employee, and keep where the other time was made', async () => {
    const hr = await as('hr');
    const mona = await idOf('mona');
    expect((await hr.put(`/api/hr/attendance/employees/${mona}/days/${mon}`).send({ status: 'ABSENT', checkIn: '09:00', checkOut: null, reason: 'Wrong' }).expect(409)).body.code).toBe('FIX_TIMES');
    await hr.put(`/api/hr/attendance/employees/${mona}/days/${mon}`).send({ status: 'PRESENT', checkIn: '09:40', checkOut: '17:00', reason: 'Forgot to check out' }).expect(200);
    expect(await line('mona', mon)).toMatchObject({ inAt: 'OFFICE', outAt: 'HR', late: 40, early: 0 });
    expect(await alerts('mona', 'ATTENDANCE_CHANGED')).toHaveLength(1);
    await hr.put(`/api/hr/attendance/employees/${mona}/days/${mon}`).send({ status: 'ABSENT', checkIn: null, checkOut: null, reason: 'A colleague checked in' }).expect(200);
    expect(await line('mona', mon)).toMatchObject({ state: 'ABSENT', checkIn: null, checkOut: null, late: 0 });
  });
});

describe('own hours', () => {
  it('replace the company’s, and people who never check in are never absent', async () => {
    let hr = await as('hr');
    const [mona, gm] = [await idOf('mona'), await idOf('gm')];
    expect((await hr.put(`/api/hr/attendance/employees/${mona}/hours`).send({ startsAt: '11:00', endsAt: null, checksIn: true }).expect(409)).body.code).toBe('HOURS');
    await hr.put(`/api/hr/attendance/employees/${mona}/hours`).send({ startsAt: '11:00', endsAt: '19:00', checksIn: true }).expect(200);
    await hr.put(`/api/hr/attendance/employees/${gm}/hours`).send({ startsAt: null, endsAt: null, checksIn: false }).expect(200);
    const [next, after] = [addDays(mon, 7), addDays(mon, 8)];
    go(next, '11:05');
    for (const k of Object.keys(agents)) delete agents[k];
    hr = await as('hr');
    expect((await check('mona', 'in', inside)).day).toMatchObject({ state: 'PRESENT', dueIn: '11:00', late: 0 });
    go(after, '00:05');
    await app.get(AttendanceClock).sweep();
    expect((await line('gm', next)).state).toBe('FREE');
    expect(await db.select().from(attendanceDays).where(and(eq(attendanceDays.employeeId, gm), eq(attendanceDays.day, next)))).toHaveLength(0);
    // A change of the hours leaves the days gone by as they were.
    await hr.put('/api/hr/attendance/setup').send({ workDays: [0, 1, 2, 3, 4, 6], startsAt: '08:00', endsAt: '16:00', grace: 0, since: after }).expect(200);
    const setup = (await hr.get('/api/hr/attendance/setup').expect(200)).body;
    expect(setup.rules).toMatchObject({ startsAt: '08:00', since: mon });
    expect(await line('youssef', addDays(mon, 1))).toMatchObject({ dueIn: '09:00', late: 0 });
  });
});

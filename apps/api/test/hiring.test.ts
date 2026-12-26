import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { eq } from 'drizzle-orm';
import type { CandidateDetail, EmployeeDetail, HiringBoard, Moves, NotificationItem, OpeningDetail, OwnHiring } from '@nova/shared';
import { resetInfra } from './setup';
import { createApp } from '../src/main';
import { seedDemo } from '../src/seed';
import { seedHr } from '../src/demo/hr';
import { addDays, businessDay } from '../src/common/time';
import { DB } from '../src/common/tokens';
import type { Db } from '../src/database/db';
import { employees, interviews, leaveRequests, users } from '../src/database/schema';
import { HiringReminders } from '../src/hr/hiring-reminders.service';

let app: INestApplication;
let db: Db;
let companyId = '';
let password = '';
const agents: Record<string, ReturnType<typeof request.agent>> = {};
const ids: Record<string, string> = {};
type Method = 'get' | 'post' | 'patch' | 'delete';

async function agent(who: string) {
  if (!agents[who]) {
    agents[who] = request.agent(app.getHttpServer());
    await agents[who].post('/api/auth/login').send({ email: `${who}@nova.test`, password }).expect(200);
  }
  return agents[who];
}
async function call<T>(who: string, method: Method, path: string, b?: object, status = method === 'post' ? 201 : 200): Promise<T> {
  const r = await (await agent(who))[method](`/api/hr/${path}`).send(b);
  expect(r.status, `${method} ${path} ${JSON.stringify(r.body)}`).toBe(status);
  return r.body as T;
}
const code = async (who: string, path: string, b?: object) => (await call<{ code: string }>(who, 'post', path, b, 409)).code;
const alerts = async (who: string, type: string) => ((await (await agent(who)).get('/api/notifications?limit=100')).body.items as NotificationItem[]).filter((n) => n.type === type);
const add = (job: string, name: string, phone: string) => call<{ id: string }>('hr', 'post', `hiring/jobs/${job}/candidates`, { name, phone, source: 'FACEBOOK' });
/** Noon in Cairo or close to it, some days from now. */
const at = (days: number, hour = '10') => `${addDays(businessDay(), days)}T${hour}:00:00Z`;
const offer = (more: object = {}) => ({ jobTitle: 'Property consultant', salary: 1_000_000, allowances: 200_000, startsOn: addDays(businessDay(), 7), contractKind: 'PERMANENT', ...more });

let job = '';
let nour = '';

beforeAll(async () => {
  await resetInfra();
  app = await createApp();
  await app.init();
  db = app.get(DB);
  const seed = (await seedDemo(db, 'hiring-pass-1')) as { companyId: string; password: string };
  ({ companyId, password } = seed);
  await seedHr(db, password);
  for (const e of await db.select({ id: users.id, email: users.email }).from(users)) ids[e.email.split('@')[0]] = e.id;
}, 60_000);
afterAll(async () => {
  await app.close();
});

describe('a job', () => {
  it('is asked for by a manager and opened by the CEO, and only then takes candidates', async () => {
    const board = await call<HiringBoard>('omar', 'get', 'hiring');
    const o = await call<{ id: string }>('omar', 'post', 'hiring/jobs', { title: 'Property consultant', orgUnitId: board.units[0].id, wanted: 1, reason: 'New project', salaryFrom: 5 });
    job = o.id;
    expect(await alerts('ceo', 'HIRE_ASKED')).toHaveLength(1);
    expect(await code('hr', `hiring/jobs/${job}/candidates`, { name: 'Too Early', phone: '01001112223', source: 'OTHER' })).toBe('OPENING_MOVED');
    await call('hr', 'post', `hiring/jobs/${job}/decide`, { approve: true }, 403);
    await call('ceo', 'post', `hiring/jobs/${job}/decide`, { approve: true });
    expect(await code('ceo', `hiring/jobs/${job}/decide`, { approve: true })).toBe('OPENING_MOVED');
    expect(await alerts('omar', 'HIRE_APPROVED')).toHaveLength(1);
    expect(await alerts('hr', 'HIRE_APPROVED')).toHaveLength(1);
  });

  it('shows managers only what they asked for, and nobody else the page', async () => {
    expect((await call<HiringBoard>('omar', 'get', 'hiring')).openings).toMatchObject([{ id: job, status: 'OPEN', salaryFrom: null }]);
    expect((await call<HiringBoard>('nadia', 'get', 'hiring')).openings).toEqual([]);
    await call('omar', 'get', `hiring/jobs/${job}`, undefined, 403);
    await call('nadia', 'post', `hiring/jobs/${job}/close`, {}, 403);
    await call('youssef', 'get', 'hiring', undefined, 403);
  });
});

describe('candidates', () => {
  it('come from an employee, who follows them, and once only for a job', async () => {
    const own = await call<OwnHiring>('youssef', 'post', 'me/hiring/friends', { openingId: job, name: 'Nour Samy', phone: '+20 100 777 8899', note: 'We studied together' });
    expect(own.jobs.map((j) => j.id)).toEqual([job]);
    expect(own.friends).toMatchObject([{ name: 'Nour Samy', stage: 'NEW' }]);
    expect(await alerts('hr', 'CANDIDATE_SENT')).toHaveLength(1);
    // The same phone, written the local way.
    expect(await code('hr', `hiring/jobs/${job}/candidates`, { name: 'Nour S.', phone: '01007778899', source: 'FACEBOOK' })).toBe('CANDIDATE_TAKEN');
    const d = await call<OpeningDetail>('hr', 'get', `hiring/jobs/${job}`);
    nour = d.candidates[0].id;
    expect(d.candidates[0]).toMatchObject({ source: 'EMPLOYEE', referredBy: { name: 'Youssef Magdy' }, hasCv: false });
    expect((await call<CandidateDetail>('hr', 'get', `hiring/candidates/${nour}`)).notes[0].text).toBe('We studied together');
  });

  it('keep a CV that the interviewer opens too', async () => {
    const hr = await agent('hr');
    await hr.post(`/api/hr/hiring/candidates/${nour}/cv`).attach('file', Buffer.from('%PDF-1.4 cv'), { filename: 'nour.pdf', contentType: 'application/pdf' }).expect(201);
    await hr.post(`/api/hr/hiring/candidates/${nour}/cv`).attach('file', Buffer.from('MZ'), { filename: 'x.exe', contentType: 'application/x-msdownload' }).expect(400);
    expect((await call<{ url: string }>('hr', 'get', `hiring/candidates/${nour}/cv/url`)).url).toBeTruthy();
  });
});

describe('an interview', () => {
  const book = (interviewerId: string, when: string) => ({ interviewerId, at: when, place: 'Meeting room' });

  it('is refused when the interviewer is on leave or busy', async () => {
    const [e] = await db.select().from(employees).where(eq(employees.userId, ids.mahmoud));
    const day = addDays(businessDay(), 3);
    await db.insert(leaveRequests).values({ companyId, employeeId: e.id, kind: 'ANNUAL', status: 'APPROVED', fromDay: day, toDay: day, days: 1, pay: 100, askedBy: ids.mahmoud });
    expect(await code('hr', `hiring/candidates/${nour}/interviews`, book(ids.mahmoud, at(3)))).toBe('INTERVIEW_AWAY');
    const c = await call<CandidateDetail>('hr', 'post', `hiring/candidates/${nour}/interviews`, book(ids.omar, at(4)));
    expect(c.stage).toBe('INTERVIEW');
    const other = await add(job, 'Hossam Aly', '01223334455');
    expect(await code('hr', `hiring/candidates/${other.id}/interviews`, book(ids.omar, `${addDays(businessDay(), 4)}T10:30:00Z`))).toBe('INTERVIEW_BUSY');
    expect(await code('hr', `hiring/candidates/${other.id}/interviews`, book(ids.omar, at(-1)))).toBe('DATES');
    await call('hr', 'post', `hiring/candidates/${other.id}/interviews`, book(ids.omar, at(4, '12')));
    await call('hr', 'post', `hiring/candidates/${other.id}/end`, { stage: 'REJECTED', note: 'No car' });
    expect(await alerts('omar', 'INTERVIEW_OFF')).toHaveLength(1);
  });

  it('reminds the interviewer, asks what they thought, and tells HR the answer', async () => {
    const mine = await call<OwnHiring>('omar', 'get', 'me/hiring');
    expect(mine.interviews).toMatchObject([{ name: 'Nour Samy', hasCv: true, verdict: null }]);
    const id = mine.interviews[0].id;
    await call('omar', 'get', `me/hiring/interviews/${id}/cv/url`);
    await call('youssef', 'get', `me/hiring/interviews/${id}/cv/url`, undefined, 404);
    expect(await code('omar', `me/hiring/interviews/${id}/answer`, { verdict: 'YES', feedback: 'Not met yet' })).toBe('INTERVIEW_MOVED');
    const clock = app.get(HiringReminders);
    const when = new Date(at(4)).getTime();
    await clock.sweep(new Date(when - 90 * 60_000));
    expect(await alerts('omar', 'INTERVIEW_SOON')).toHaveLength(0);
    await clock.sweep(new Date(when - 30 * 60_000));
    await clock.sweep(new Date(when - 20 * 60_000));
    expect(await alerts('omar', 'INTERVIEW_SOON')).toHaveLength(1);
    await clock.sweep(new Date(when + 130 * 60_000));
    expect(await alerts('omar', 'INTERVIEW_ANSWER')).toHaveLength(1);
    await db.update(interviews).set({ at: new Date(Date.now() - 60_000) }).where(eq(interviews.id, id));
    expect(await code('youssef', `me/hiring/interviews/${id}/answer`, { verdict: 'YES', feedback: 'Not mine' })).toBe('INTERVIEW_MOVED');
    await call('omar', 'post', `me/hiring/interviews/${id}/answer`, { verdict: 'YES', feedback: 'Knows New Cairo well' });
    expect(await alerts('hr', 'INTERVIEW_ANSWERED')).toHaveLength(1);
    expect((await call<OpeningDetail>('hr', 'get', `hiring/jobs/${job}`)).candidates[0].verdicts).toEqual(['YES']);
  });
});

describe('an offer', () => {
  it('waits for the CEO and goes back when it is refused', async () => {
    expect((await call<CandidateDetail>('hr', 'post', `hiring/candidates/${nour}/offer`, offer({ salary: 9_000_000 }))).stage).toBe('OFFER');
    expect(await code('hr', `hiring/candidates/${nour}/offer`, offer())).toBe('OFFER_WAITING');
    expect(await code('hr', `hiring/candidates/${nour}/hire`)).toBe('OFFER_MOVED');
    expect(await code('hr', `hiring/jobs/${job}/close`, {})).toBe('OFFER_WAITING');
    expect((await call<HiringBoard>('ceo', 'get', 'hiring')).offers).toMatchObject([{ name: 'Nour Samy', salary: 9_000_000 }]);
    await call('hr', 'post', `hiring/candidates/${nour}/offer/decide`, { approve: true }, 403);
    expect((await call<CandidateDetail>('ceo', 'post', `hiring/candidates/${nour}/offer/decide`, { approve: false, note: 'Too much' })).stage).toBe('INTERVIEW');
    expect(await alerts('hr', 'OFFER_REFUSED')).toHaveLength(1);
    expect(await code('hr', `hiring/candidates/${nour}/offer`, offer({ contractKind: 'FIXED' }))).toBe('DATES');
  });

  it('becomes an employee file with the approved salary, the CV and nothing left but a login and a place', async () => {
    await call('hr', 'post', `hiring/candidates/${nour}/offer`, offer());
    await call('ceo', 'post', `hiring/candidates/${nour}/offer/decide`, { approve: true });
    const { employeeId } = await call<{ employeeId: string }>('hr', 'post', `hiring/candidates/${nour}/hire`);
    const e = await call<EmployeeDetail>('hr', 'get', `employees/${employeeId}`);
    expect(e).toMatchObject({ name: 'Nour Samy', jobTitle: 'Property consultant', startDate: offer().startsOn, contractKind: 'PERMANENT', salaryNext: { salary: 1_000_000, allowances: 200_000, status: 'APPROVED' } });
    expect(e.documents).toMatchObject([{ kind: 'CV', fileName: 'nour.pdf' }]);
    expect((await call<Moves>('hr', 'get', 'moves')).joining.find((j) => j.id === employeeId)?.missing).toEqual(['FILE', 'LOGIN', 'PLACE']);
    expect(await alerts('gm', 'EMPLOYEE_JOINED')).toHaveLength(1);
    expect(await alerts('youssef', 'FRIEND_HIRED')).toHaveLength(1);
    expect((await call<HiringBoard>('omar', 'get', 'hiring')).openings[0]).toMatchObject({ status: 'FILLED', stages: { HIRED: 1, REJECTED: 1 } });
    expect(await code('hr', `hiring/candidates/${nour}/hire`)).toBe('CANDIDATE_MOVED');
    await call('hr', 'delete', `hiring/candidates/${nour}`, undefined, 409);
  });

  it('never makes a second file for someone who worked here', async () => {
    const o = await call<{ id: string }>('ceo', 'post', 'hiring/jobs', { title: 'Accountant', wanted: 2, reason: 'More work' });
    const c = await add(o.id, 'Nour Samy', '01007778899');
    expect(await call<CandidateDetail>('hr', 'get', `hiring/candidates/${c.id}`)).toMatchObject({ file: { name: 'Nour Samy' }, before: [{ title: 'Property consultant', stage: 'HIRED' }] });
    await call('ceo', 'post', `hiring/candidates/${c.id}/offer`, offer());
    expect(await code('hr', `hiring/candidates/${c.id}/hire`)).toBe('CANDIDATE_KNOWN');
    expect((await call<CandidateDetail>('hr', 'post', `hiring/candidates/${c.id}/offer/end`, { status: 'DECLINED' })).stage).toBe('INTERVIEW');
    await call('hr', 'delete', `hiring/candidates/${c.id}`);
    expect((await call<OpeningDetail>('hr', 'get', `hiring/jobs/${o.id}`)).candidates).toEqual([]);
  });
});

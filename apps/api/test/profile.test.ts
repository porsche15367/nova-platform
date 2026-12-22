import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { resetInfra } from './setup';
import { createApp } from '../src/main';
import { seedDemo } from '../src/seed';
import { DB } from '../src/common/tokens';
import type { Db } from '../src/database/db';
import { memberships, users } from '../src/database/schema';

let app: INestApplication;
let db: Db;
let seed: Awaited<ReturnType<typeof seedDemo>> & { skipped: false };
const agents: Record<string, ReturnType<typeof request.agent>> = {};
const U = (who: string) => seed.users[`${who}@nova.test`];

async function as(who: string, password = seed.password) {
  const email = `${who}@nova.test`;
  if (!agents[email]) {
    const ag = request.agent(app.getHttpServer());
    const r = await ag.post('/api/auth/login').send({ email, password });
    expect(r.status, `login ${email}`).toBe(200);
    agents[email] = ag;
  }
  return agents[email];
}

beforeAll(async () => {
  await resetInfra();
  app = await createApp();
  await app.init();
  db = app.get(DB);
  seed = (await seedDemo(db, 'profile-password-1')) as typeof seed;
});

afterAll(async () => {
  await app?.close();
});

describe('profiles', () => {
  it('shows your own profile with where you sit, who you report to and your sign-in details', async () => {
    const r = await (await as('youssef')).get('/api/profile/me').expect(200);
    expect(r.body).toMatchObject({ name: 'Youssef Magdy', email: 'youssef@nova.test', isSelf: true, isCeo: false });
    expect(r.body.account).toMatchObject({ isActive: true });
    expect(r.body.account.lastLoginAt).toBeTruthy();
    expect(r.body.placements).toHaveLength(1);
    expect(r.body.placements[0]).toMatchObject({ role: 'SALESMAN', unitName: 'Team 3', reportsTo: { name: 'Mahmoud Nabil', role: 'TEAM_LEADER' } });
    expect(r.body.placements[0].unitPath.slice(1)).toEqual(['Sales', "Omar Hassan's unit", 'Team 3']);
  });

  it('walks up the chain: team leader to sales manager to director to GM to CEO', async () => {
    const gm = await as('gm');
    const boss = async (who: string) => (await gm.get(`/api/profile/${U(who)}`).expect(200)).body.placements[0].reportsTo;
    expect(await boss('mahmoud')).toMatchObject({ name: 'Omar Hassan', role: 'SALES_MANAGER' });
    expect(await boss('omar')).toMatchObject({ name: 'Rasha Mounir', role: 'DIRECTOR' });
    expect(await boss('director')).toMatchObject({ name: 'Khaled Amer', role: 'GM' });
    expect(await boss('ops')).toMatchObject({ name: 'Khaled Amer', role: 'GM' });
    expect(await boss('gm')).toMatchObject({ name: 'Hossam Galal', role: 'CEO' });
  });

  it('lists direct reports', async () => {
    const r = await (await as('mahmoud')).get('/api/profile/me').expect(200);
    expect(r.body.directReports.map((p: { name: string }) => p.name).sort()).toEqual(['Ahmed Samir', 'Mona Ashraf', 'Rania Fouad', 'Youssef Magdy']);
    const gm = (await (await as('gm')).get('/api/profile/me').expect(200)).body.directReports.map((p: { name: string }) => p.name);
    expect(gm).toEqual(expect.arrayContaining(['Rasha Mounir', 'Sara Farid', 'Laila Hamed']));
    expect(gm).not.toContain('Youssef Magdy');
  });

  it('lets colleagues see a profile but keeps sign-in details to the person and those who manage logins', async () => {
    const seen = (await (await as('karim')).get(`/api/profile/${U('youssef')}`).expect(200)).body;
    expect(seen).toMatchObject({ name: 'Youssef Magdy', isSelf: false, account: null });
    const byGm = (await (await as('gm')).get(`/api/profile/${U('youssef')}`).expect(200)).body;
    expect(byGm.account).toMatchObject({ isActive: true });
    // Nobody below the CEO sees the CEO's sign-in details.
    expect((await (await as('gm')).get(`/api/profile/${U('ceo')}`)).status).toBe(404);
  });

  it('hides people in other companies', async () => {
    const [u] = await db.insert(users).values({ name: 'Elsewhere', email: 'elsewhere@nova.test', passwordHash: 'x' }).returning();
    await db.insert(memberships).values({ userId: u.id, companyId: seed.otherCompanyId, orgUnitId: seed.units.otherCompanySales, role: 'SALESMAN' });
    expect((await (await as('youssef')).get(`/api/profile/${u.id}`)).status).toBe(404);
    expect((await (await as('ceo')).get(`/api/profile/${u.id}`)).status).toBe(200);
    await (await as('youssef')).get('/api/profile/00000000-0000-0000-0000-000000000000').expect(404);
  });

  it('lets you update your own phone, and nothing else', async () => {
    const y = await as('youssef');
    await y.patch('/api/profile/me').send({ phone: '0100 111 2233' }).expect(200);
    expect((await y.get('/api/profile/me')).body.phone).toBe('0100 111 2233');
    await y.patch('/api/profile/me').send({ phone: '12' }).expect(400);
  });
});

describe('mobile sign-in', () => {
  it('returns the token in the body and sets no cookie; the web gets the cookie and no token', async () => {
    const http = () => request(app.getHttpServer());
    const mobile = await http().post('/api/auth/login').set('X-Client', 'mobile').send({ email: 'youssef@nova.test', password: seed.password }).expect(200);
    expect(typeof mobile.body.token).toBe('string');
    expect(mobile.headers['set-cookie']).toBeUndefined();
    await http().get('/api/profile/me').set('Authorization', `Bearer ${mobile.body.token}`).expect(200);

    const web = await http().post('/api/auth/login').send({ email: 'youssef@nova.test', password: seed.password }).expect(200);
    expect(web.body.token).toBeUndefined();
    expect(String(web.headers['set-cookie'])).toContain('=');
  });
});

describe('change password', () => {
  it('needs the current password, a new one of 10+ characters, and signs out your other sessions', async () => {
    const first = await as('dina');
    const second = request.agent(app.getHttpServer());
    await second.post('/api/auth/login').send({ email: 'dina@nova.test', password: seed.password }).expect(200);

    await first.post('/api/auth/password').send({ currentPassword: 'wrong-password', newPassword: 'brand-new-pass-1' }).expect(400);
    await first.post('/api/auth/password').send({ currentPassword: seed.password, newPassword: 'short' }).expect(400);
    await first.post('/api/auth/password').send({ currentPassword: seed.password, newPassword: seed.password }).expect(400);
    await first.post('/api/auth/password').send({ currentPassword: seed.password, newPassword: 'brand-new-pass-1' }).expect(200);

    await first.get('/api/auth/me').expect(200); // this session stays
    await second.get('/api/auth/me').expect(401); // the other one is signed out
    await request(app.getHttpServer()).post('/api/auth/login').send({ email: 'dina@nova.test', password: seed.password }).expect(401);
    await request(app.getHttpServer()).post('/api/auth/login').send({ email: 'dina@nova.test', password: 'brand-new-pass-1' }).expect(200);
  });
});

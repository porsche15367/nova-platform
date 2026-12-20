/**
 * QA suite for profiles and change password (PR 10). Named after the cases in profile-test-plan.md.
 * Tests assert the requirement, so a failing test is a bug, not a test to change.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { resetInfra } from './setup';
import { createApp } from '../src/main';
import { ensureSuperAdmin, seedDemo } from '../src/seed';
import { DB } from '../src/common/tokens';
import type { Db } from '../src/database/db';

let app: INestApplication;
let db: Db;
let seed: Awaited<ReturnType<typeof seedDemo>> & { skipped: false };
const agents: Record<string, ReturnType<typeof request.agent>> = {};
const U = (w: string) => seed.users[`${w}@nova.test`];

async function login(who: string, password = seed.password) {
  const ag = request.agent(app.getHttpServer());
  const r = await ag.post('/api/auth/login').send({ email: `${who}@nova.test`, password });
  return { ag, status: r.status };
}
async function as(who: string) {
  if (!agents[who]) {
    const { ag, status } = await login(who);
    expect(status, `login ${who}`).toBe(200);
    agents[who] = ag;
  }
  return agents[who];
}

beforeAll(async () => {
  await resetInfra();
  app = await createApp();
  await app.init();
  db = app.get(DB);
  seed = (await seedDemo(db, 'qa-prof-password-1')) as typeof seed;
  await ensureSuperAdmin(db, seed.password);
});

afterAll(async () => {
  await app?.close();
});

describe('Profiles', () => {
  it('PF-01 the chain of command: salesman > TL > SM > director > GM > the group CEO (not the super admin)', async () => {
    const chain: Array<[string, string]> = [
      ['youssef', 'Mahmoud Nabil'],
      ['mahmoud', 'Omar Hassan'],
      ['omar', 'Rasha Mounir'],
      ['director', 'Khaled Amer'],
      ['gm', 'Hossam Galal'],
    ];
    for (const [who, boss] of chain) {
      const p = (await (await as(who)).get('/api/profile/me').expect(200)).body;
      expect(p.placements[0].reportsTo?.name, who).toBe(boss);
    }
  });

  it('PF-02 direct reports: a TL sees their salesmen, an SM their team leaders, a salesman none', async () => {
    const tl = (await (await as('mahmoud')).get('/api/profile/me')).body;
    expect(tl.directReports.map((p: { name: string }) => p.name).sort()).toEqual(['Ahmed Samir', 'Mona Ashraf', 'Rania Fouad', 'Youssef Magdy']);
    const sm = (await (await as('omar')).get('/api/profile/me')).body;
    expect(sm.directReports.map((p: { name: string }) => p.name).sort()).toEqual(['Hady Salem', 'Mahmoud Nabil']);
    expect((await (await as('youssef')).get('/api/profile/me')).body.directReports).toEqual([]);
  });

  it('PF-03 a turned-off login drops out of direct reports', async () => {
    const gm = await as('gm');
    await gm.post(`/api/org/users/${U('mona')}/active`).send({ active: false }).expect(201);
    try {
      const tl = (await (await as('mahmoud')).get('/api/profile/me')).body;
      expect(tl.directReports.map((p: { name: string }) => p.name)).not.toContain('Mona Ashraf');
    } finally {
      await gm.post(`/api/org/users/${U('mona')}/active`).send({ active: true });
    }
  });

  it('PF-04 sign-in details: hidden from colleagues, shown to self, the GM and the CEO', async () => {
    const path = `/api/profile/${U('youssef')}`;
    for (const who of ['mona', 'mahmoud', 'omar', 'director', 'ops', 'finance']) {
      const r = await (await as(who)).get(path);
      expect(r.status, who).toBe(200);
      expect(r.body.account, `${who} sees Youssef's sign-in details`).toBeNull();
    }
    for (const who of ['youssef', 'gm', 'ceo', 'admin']) {
      const ag = await as(who);
      if (who === 'admin') await ag.put('/api/auth/company').send({ companyId: seed.companyId });
      expect((await ag.get(path)).body.account, who).not.toBeNull();
    }
  });

  it('PF-05 nobody below the CEO sees the CEO’s sign-in details', async () => {
    for (const who of ['gm', 'youssef']) {
      const r = await (await as(who)).get(`/api/profile/${U('ceo')}`);
      expect(r.status === 404 || r.body.account === null, `${who}: ${r.status} ${JSON.stringify(r.body.account)}`).toBe(true);
    }
  });

  it('PF-06 people in another company are not found; bad ids are handled', async () => {
    const ceo = await as('ceo');
    const r = await ceo
      .post('/api/org/users')
      .send({ name: 'Other Co Person', email: 'otherco@nova.test', password: 'first-pass-123', orgUnitId: seed.units.otherCompanySales, role: 'OPERATIONS', companyId: seed.otherCompanyId });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const otherId = r.body.id ?? r.body.userId;
    await (await as('youssef')).get(`/api/profile/${otherId}`).expect(404);
    await (await as('youssef')).get('/api/profile/00000000-0000-4000-8000-000000000000').expect(404);
    await (await as('youssef')).get('/api/profile/not-a-uuid').expect(400);
  });

  it('PF-07 only your own phone can be changed, and it must look like a phone number', async () => {
    const y = await as('youssef');
    await y.patch('/api/profile/me').send({ phone: '0100 111 2233' }).expect(200);
    expect((await y.get('/api/profile/me')).body.phone).toBe('0100 111 2233');
    await y.patch('/api/profile/me').send({ phone: '1234' }).expect(400);
    const junk = await y.patch('/api/profile/me').send({ phone: '12345678 call after 5pm <b>' });
    expect(junk.status, 'phone with words and markup accepted').toBe(400);
    expect((await y.patch(`/api/profile/${U('mona')}`).send({ phone: '01000000000' })).status).not.toBe(200);
    // Name and email are not editable through the profile.
    await y.patch('/api/profile/me').send({ name: 'Hacker', email: 'x@y.z' });
    const me = (await y.get('/api/profile/me')).body;
    expect(me).toMatchObject({ name: 'Youssef Magdy', email: 'youssef@nova.test' });
  });
});

describe('Change password', () => {
  it('PW-01 refuses a wrong current password, a short one and the same one', async () => {
    const y = await as('youssef');
    expect((await y.post('/api/auth/password').send({ currentPassword: 'wrong-one-123', newPassword: 'brand-new-pass-1' })).status).toBe(400);
    expect((await y.post('/api/auth/password').send({ currentPassword: seed.password, newPassword: 'short' })).status).toBe(400);
    expect((await y.post('/api/auth/password').send({ currentPassword: seed.password, newPassword: seed.password })).status).toBe(400);
  });

  it('PW-02 a change signs out other sessions, keeps this one, and the old password stops working', async () => {
    const a = (await login('rania')).ag;
    const b = (await login('rania')).ag;
    await a.post('/api/auth/password').send({ currentPassword: seed.password, newPassword: 'rania-new-pass-2026' }).expect(200);
    await a.get('/api/auth/me').expect(200);
    await b.get('/api/auth/me').expect(401);
    expect((await login('rania')).status).toBe(401);
    expect((await login('rania', 'rania-new-pass-2026')).status).toBe(200);
  });

  it('PW-03 guessing the current password is slowed down like the sign-in page', async () => {
    const k = (await login('karim')).ag;
    const codes: number[] = [];
    for (let i = 0; i < 12; i++) {
      codes.push((await k.post('/api/auth/password').send({ currentPassword: `guess-${i}-xxxx`, newPassword: 'whatever-new-123' })).status);
    }
    expect(codes.some((c) => c === 429 || c === 401 || c === 423), `12 wrong guesses all answered: ${[...new Set(codes)].join(',')}`).toBe(true);
  });
});

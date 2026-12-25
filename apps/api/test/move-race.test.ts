/**
 * Two managers moving the same lead: the one who saw an old holder gets 409 with who has it now.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { eq } from 'drizzle-orm';
import { resetInfra } from './setup';
import { campaign } from './campaigns';
import { createApp } from '../src/main';
import { seedDemo } from '../src/seed';
import { DB } from '../src/common/tokens';
import type { Db } from '../src/database/db';
import { leads } from '../src/database/schema';

let app: INestApplication;
let db: Db;
let seed: Awaited<ReturnType<typeof seedDemo>> & { skipped: false };
const agents: Record<string, ReturnType<typeof request.agent>> = {};
const U = (who: string) => seed.users[`${who}@nova.test`];

async function as(who: string) {
  const email = `${who}@nova.test`;
  if (!agents[email]) {
    const ag = request.agent(app.getHttpServer());
    const r = await ag.post('/api/auth/login').send({ email, password: seed.password });
    expect(r.status, `login ${email}`).toBe(200);
    agents[email] = ag;
  }
  return agents[email];
}

let seq = 0;
async function lead(extra: Record<string, unknown> = {}, to = 'youssef') {
  seq += 1;
  const phone = `0107${String(1000000 + seq * 37).slice(-7)}`;
  const r = await (await as('ops'))
    .post('/api/leads')
    .send({ phone, clientName: `Mine ${seq}`, campaignId: await campaign('FACEBOOK'), propertyType: 'APARTMENT', ...extra });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  const id = r.body.id as string;
  const tl = to === 'karim' ? 'hady' : 'mahmoud';
  for (const [by, who] of [
    ['ops', 'omar'],
    ['omar', tl],
    [tl, to],
  ]) {
    const a = await (await as(by)).post(`/api/leads/${id}/assign`).send({ toUserId: U(who) });
    expect(a.status, JSON.stringify(a.body)).toBe(201);
  }
  return { id, phone };
}

beforeAll(async () => {
  await resetInfra();
  app = await createApp();
  await app.init();
  db = app.get(DB);
  seed = (await seedDemo(db, 'race-password-123')) as typeof seed;
});

afterAll(async () => {
  await app?.close();
});

describe('expectHolderId on assign and recycle', () => {
  it('refuses a move based on an old holder, and says who has it now', async () => {
    const { id } = await lead();
    const youssef = U('youssef');
    // The sales manager moves it first, to Mona.
    await (await as('omar')).post(`/api/leads/${id}/assign`).send({ toUserId: U('mona'), reason: 'absent', expectHolderId: youssef }).expect(201);
    // The team leader's popup still showed Youssef.
    const r = await (await as('mahmoud')).post(`/api/leads/${id}/assign`).send({ toUserId: U('rania'), reason: 'late', expectHolderId: youssef });
    expect(r.status).toBe(409);
    expect(r.body).toMatchObject({ code: 'HOLDER_CHANGED' });
    expect(String(r.body.message)).toContain('Mona');
    const [row] = await db.select().from(leads).where(eq(leads.id, id));
    expect(row!.holderUserId).toBe(U('mona'));
  });

  it('works as before when the holder matches or nothing is sent', async () => {
    const { id } = await lead();
    await (await as('mahmoud')).post(`/api/leads/${id}/assign`).send({ toUserId: U('rania'), reason: 'late', expectHolderId: U('youssef') }).expect(201);
    await (await as('mahmoud')).post(`/api/leads/${id}/assign`).send({ toUserId: U('youssef'), reason: 'back' }).expect(201);
  });
});

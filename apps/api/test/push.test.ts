/** Phone pushes: registering a phone, the words in each person's language, and forgetting dead tokens. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { eq } from 'drizzle-orm';
import { resetInfra } from './setup';
import { createApp } from '../src/main';
import { seedDemo } from '../src/seed';
import { DB } from '../src/common/tokens';
import type { Db } from '../src/database/db';
import { pushDevices, sessions, users } from '../src/database/schema';
import { NotificationsService } from '../src/notifications/notifications.service';
import { PushService, type PushMessage } from '../src/notifications/push.service';
import { resetEnvForTests } from '../src/config/env';

let app: INestApplication;
let db: Db;
let svc: NotificationsService;
let push: PushService;
let seed: Awaited<ReturnType<typeof seedDemo>> & { skipped: false };
let agent: ReturnType<typeof request.agent>;
const sent: PushMessage[][] = [];
let reply: (m: PushMessage[]) => Array<{ status: string; details?: { error?: string } }> = (m) => m.map(() => ({ status: 'ok' }));
const me = () => seed.users['youssef@nova.test'];
const TOKEN = 'ExponentPushToken[abc123DEF]';
const flush = () => new Promise((r) => setTimeout(r, 150));

beforeAll(async () => {
  process.env.PUSH_ENABLED = 'true';
  resetEnvForTests();
  await resetInfra();
  app = await createApp();
  await app.init();
  db = app.get(DB);
  svc = app.get(NotificationsService);
  push = app.get(PushService);
  push.transport = async (m) => {
    sent.push(m);
    return reply(m);
  };
  seed = (await seedDemo(db, 'push-password-123')) as typeof seed;
  agent = request.agent(app.getHttpServer());
  await agent.post('/api/auth/login').send({ email: 'youssef@nova.test', password: seed.password }).expect(200);
});

afterAll(async () => {
  delete process.env.PUSH_ENABLED;
  resetEnvForTests();
  await app?.close();
});

describe('push notifications', () => {
  it('rejects anything that is not an Expo push token', async () => {
    await agent.post('/api/notifications/devices').send({ token: 'hello', platform: 'ios' }).expect(400);
  });

  it('a registered phone gets the alert in the reader language, with the lead to open', async () => {
    await agent.post('/api/notifications/devices').send({ token: TOKEN, platform: 'ios' }).expect(200);
    await db.update(users).set({ locale: 'ar' }).where(eq(users.id, me()));
    sent.length = 0;
    const [row] = await svc.send([me()], {
      companyId: seed.companyId,
      type: 'LEAD_MOVED',
      title: 'fallback',
      body: 'fallback',
      data: { client: 'Mona Adel', toName: 'Karim' },
    });
    await flush();
    expect(sent).toHaveLength(1);
    const m = sent[0]![0]!;
    expect(m.to).toBe(TOKEN);
    expect(m.title).not.toBe('fallback');
    expect(m.title + m.body).toMatch(/[\u0600-\u06ff]/);
    expect(m.data).toMatchObject({ notificationId: row!.id, companyId: seed.companyId, type: 'LEAD_MOVED' });
    expect(m.badge).toBeGreaterThan(0);
  });

  it('the accountant’s due-date reminder rings, in Arabic, with the deal to open', async () => {
    sent.length = 0;
    const dealId = '7d9f3c1e-0000-4000-8000-000000000001';
    await svc.send([me()], {
      companyId: seed.companyId,
      type: 'COLLECT_DUE',
      title: 'fallback',
      body: 'fallback',
      data: { client: 'Mona Adel', code: 'A-12', amount: 25_000_000, day: '2026-12-25', dealId },
    });
    await flush();
    const m = sent[0]![0]!;
    expect(m).toMatchObject({ sound: 'default', priority: 'high', channelId: 'urgent' });
    expect(m.title).toContain('Mona Adel');
    expect(m.body).toContain('250,000.00');
    expect(m.data).toMatchObject({ type: 'COLLECT_DUE', dealId, leadId: null });
  });

  it('a phone signed in by someone else moves to them', async () => {
    const other = seed.users['karim@nova.test'] ?? Object.values(seed.users).find((u) => u !== me())!;
    const [sess] = await db.select().from(sessions).limit(1);
    await push.register(other, sess!.id, TOKEN, 'ios');
    const rows = await db.select().from(pushDevices).where(eq(pushDevices.token, TOKEN));
    expect(rows).toHaveLength(1);
    expect(rows[0]!.userId).toBe(other);
    await agent.post('/api/notifications/devices').send({ token: TOKEN, platform: 'ios' }).expect(200);
  });

  it('forgets a token Expo says is no longer registered', async () => {
    reply = (m) => m.map(() => ({ status: 'error', details: { error: 'DeviceNotRegistered' } }));
    await svc.send([me()], { companyId: seed.companyId, type: 'LEAD_ASSIGNED', title: 't', body: 'b' });
    await flush();
    expect(await db.select().from(pushDevices).where(eq(pushDevices.token, TOKEN))).toHaveLength(0);
    reply = (m) => m.map(() => ({ status: 'ok' }));
  });

  it('sends nothing once the sign-in has expired or the person is turned off, and signing out removes the phone', async () => {
    await agent.post('/api/notifications/devices').send({ token: TOKEN, platform: 'ios' }).expect(200);
    await db.update(sessions).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(sessions.userId, me()));
    sent.length = 0;
    await svc.send([me()], { companyId: seed.companyId, type: 'LEAD_ASSIGNED', title: 't', body: 'b' });
    await flush();
    expect(sent).toHaveLength(0);
    await db.update(sessions).set({ expiresAt: new Date(Date.now() + 86_400_000) }).where(eq(sessions.userId, me()));
    await db.update(users).set({ isActive: false }).where(eq(users.id, me()));
    await svc.send([me()], { companyId: seed.companyId, type: 'LEAD_ASSIGNED', title: 't', body: 'b' });
    await flush();
    expect(sent).toHaveLength(0);
    await db.update(users).set({ isActive: true }).where(eq(users.id, me()));
    const [dev] = await db.select().from(pushDevices).where(eq(pushDevices.token, TOKEN));
    await db.delete(sessions).where(eq(sessions.id, dev!.sessionId));
    expect(await db.select().from(pushDevices).where(eq(pushDevices.token, TOKEN))).toHaveLength(0);
    await agent.post('/api/auth/login').send({ email: 'youssef@nova.test', password: seed.password }).expect(200);
  });

  it('a person cannot remove someone else’s phone', async () => {
    const other = Object.values(seed.users).find((u) => u !== me())!;
    const [sess] = await db.select().from(sessions).where(eq(sessions.userId, me())).limit(1);
    await push.register(other, sess!.id, 'ExponentPushToken[otherPhone1]', 'ios');
    await agent.post('/api/notifications/devices/remove').send({ token: 'ExponentPushToken[otherPhone1]' }).expect(200);
    expect(await db.select().from(pushDevices).where(eq(pushDevices.token, 'ExponentPushToken[otherPhone1]'))).toHaveLength(1);
  });

  it('signing out removes the phone, and a failing push never breaks sending', async () => {
    await agent.post('/api/notifications/devices').send({ token: TOKEN, platform: 'android' }).expect(200);
    await agent.post('/api/notifications/devices/remove').send({ token: TOKEN }).expect(200);
    expect(await db.select().from(pushDevices).where(eq(pushDevices.token, TOKEN))).toHaveLength(0);
    await agent.post('/api/notifications/devices').send({ token: TOKEN, platform: 'android' }).expect(200);
    push.transport = async () => {
      throw new Error('network down');
    };
    const rows = await svc.send([me()], { companyId: seed.companyId, type: 'LEAD_ASSIGNED', title: 't', body: 'b' });
    expect(rows).toHaveLength(1);
    await flush();
  });
});

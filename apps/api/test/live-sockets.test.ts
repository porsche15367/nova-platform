/** Live alerts stop the moment a sign-in ends: signed out, login turned off, password changed, or too old. */
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { io, type Socket } from 'socket.io-client';
import { resetInfra } from './setup';
import { createApp } from '../src/main';
import { seedDemo } from '../src/seed';
import { DB } from '../src/common/tokens';
import type { Db } from '../src/database/db';
import { sessions } from '../src/database/schema';
import { NotificationsGateway } from '../src/notifications/notifications.gateway';
import { NotificationsService } from '../src/notifications/notifications.service';

let app: NestExpressApplication;
let db: Db;
let seed: Awaited<ReturnType<typeof seedDemo>> & { skipped: false };
let port: number;
let socks: Socket[] = [];

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(ok: () => boolean) {
  for (let i = 0; i < 100 && !ok(); i++) await pause(20);
}

async function login(email: string, password = seed.password) {
  const r = await request(app.getHttpServer())
    .post('/api/auth/login')
    .set('x-client', 'mobile')
    .send({ email, password })
    .expect(200);
  return r.body.token as string;
}
const as = (token: string) => ({ authorization: `Bearer ${token}` });

/** An open screen: connected, in its rooms, and noting the alerts it gets. */
async function screen(token: string) {
  const sock = io(`http://127.0.0.1:${port}`, {
    path: '/api/socket.io',
    addTrailingSlash: false,
    transports: ['websocket'],
    auth: { token },
    reconnection: false,
    forceNew: true,
  });
  socks.push(sock);
  const got: string[] = [];
  sock.on('notification', (n: { title: string }) => got.push(n.title));
  await new Promise<void>((r) => sock.on('connect', () => r()));
  const before = got.length;
  // In its rooms once a probe arrives.
  for (let i = 0; i < 50 && got.length === before && sock.connected; i++) {
    await alert(await userOf(token), 'probe');
    await pause(40);
  }
  got.length = 0;
  return { sock, got };
}
const userOf = async (token: string) =>
  (await request(app.getHttpServer()).get('/api/auth/me').set(as(token)).expect(200)).body.id as string;
const alert = (userId: string, title: string) =>
  app
    .get(NotificationsService)
    .send([userId], { companyId: seed.companyId, type: 'LEAD_ASSIGNED', title, body: 'b' });

beforeAll(async () => {
  await resetInfra();
  app = await createApp();
  await app.listen(0);
  port = (app.getHttpServer().address() as AddressInfo).port;
  db = app.get(DB);
  seed = (await seedDemo(db, 'sockets-password-123')) as typeof seed;
});
beforeEach(() => {
  for (const s of socks) s.disconnect();
  socks = [];
});
afterAll(async () => {
  for (const s of socks) s.disconnect();
  await app?.close();
});

describe('live alerts end with the sign-in', () => {
  it('signing out cuts that sign-in only', async () => {
    const [a, b] = [await login('youssef@nova.test'), await login('youssef@nova.test')];
    const [one, two] = [await screen(a), await screen(b)];
    await request(app.getHttpServer()).post('/api/auth/logout').set(as(a)).expect(200);
    await until(() => !one.sock.connected);
    expect(one.sock.connected).toBe(false);
    await alert(seed.users['youssef@nova.test'], 'after');
    await until(() => two.got.includes('after'));
    expect(two.got).toContain('after');
    expect(one.got).not.toContain('after');
  });

  it('turning a login off cuts every screen that person has open, and nobody else', async () => {
    const gm = await login('gm@nova.test');
    const [one, two, other] = [
      await screen(await login('mona@nova.test')),
      await screen(await login('mona@nova.test')),
      await screen(await login('youssef@nova.test')),
    ];
    const id = seed.users['mona@nova.test'];
    await request(app.getHttpServer())
      .post(`/api/org/users/${id}/active`)
      .set(as(gm))
      .send({ active: false })
      .expect((r) => expect(r.status).toBeLessThan(300));
    await until(() => !one.sock.connected && !two.sock.connected);
    expect([one.sock.connected, two.sock.connected, other.sock.connected]).toEqual([false, false, true]);
  });

  it('a password reset cuts every screen; changing your own keeps the one you are on', async () => {
    const gm = await login('gm@nova.test');
    const id = seed.users['rania@nova.test'];
    const reset = await screen(await login('rania@nova.test'));
    await request(app.getHttpServer())
      .post(`/api/org/users/${id}/password`)
      .set(as(gm))
      .send({ password: 'a-new-password-1' })
      .expect((r) => expect(r.status).toBeLessThan(300));
    await until(() => !reset.sock.connected);
    expect(reset.sock.connected).toBe(false);

    const mine = await login('rania@nova.test', 'a-new-password-1');
    const [here, there] = [
      await screen(mine),
      await screen(await login('rania@nova.test', 'a-new-password-1')),
    ];
    await request(app.getHttpServer())
      .post('/api/auth/password')
      .set(as(mine))
      .send({ currentPassword: 'a-new-password-1', newPassword: 'another-password-2' })
      .expect(200);
    await until(() => !there.sock.connected);
    expect([here.sock.connected, there.sock.connected]).toEqual([true, false]);
  });

  it('a sign-in that expired is cut by the regular check, and one past the hard limit no longer works', async () => {
    const token = await login('karim@nova.test');
    const s = await screen(token);
    const gateway = app.get(NotificationsGateway);
    await gateway.dropEnded();
    await pause(50);
    expect(s.sock.connected).toBe(true);
    await db
      .update(sessions)
      .set({ createdAt: new Date(Date.now() - 31 * 86_400_000) })
      .where(eq(sessions.userId, seed.users['karim@nova.test']));
    await gateway.dropEnded();
    await until(() => !s.sock.connected);
    expect(s.sock.connected).toBe(false);
    await request(app.getHttpServer()).get('/api/auth/me').set(as(token)).expect(401);
  });
});

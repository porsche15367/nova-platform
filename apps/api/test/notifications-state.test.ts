/**
 * The bell's two counts: unread (not opened) and unseen (arrived since the bell was last opened),
 * both for the active company only.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { eq, ne } from 'drizzle-orm';
import { resetInfra } from './setup';
import { createApp } from '../src/main';
import { seedDemo } from '../src/seed';
import { DB } from '../src/common/tokens';
import type { Db } from '../src/database/db';
import { companies, notifications } from '../src/database/schema';
import { NotificationsService } from '../src/notifications/notifications.service';

let app: INestApplication;
let db: Db;
let svc: NotificationsService;
let seed: Awaited<ReturnType<typeof seedDemo>> & { skipped: false };
let agent: ReturnType<typeof request.agent>;
const me = () => seed.users['youssef@nova.test'];

const state = async () => {
  const b = (await agent.get('/api/notifications').query({ limit: '50' }).expect(200)).body;
  return { unread: b.unread as number, unseen: b.unseen as number, ids: (b.items as Array<{ id: string }>).map((x) => x.id) };
};
const send = async (n: number, companyId = seed.companyId) => {
  const out = [];
  for (let k = 0; k < n; k++) out.push(...(await svc.send([me()], { companyId, type: 'LEAD_ASSIGNED', title: 't', body: 'b' })));
  return out;
};

beforeAll(async () => {
  await resetInfra();
  app = await createApp();
  await app.init();
  db = app.get(DB);
  svc = app.get(NotificationsService);
  seed = (await seedDemo(db, 'notif-password-123')) as typeof seed;
  agent = request.agent(app.getHttpServer());
  await agent.post('/api/auth/login').send({ email: 'youssef@nova.test', password: seed.password }).expect(200);
});

afterAll(async () => {
  await app?.close();
});

describe('notification counts', () => {
  it('starts at zero, and new notifications raise both counts', async () => {
    const s0 = await state();
    await send(3);
    const s1 = await state();
    expect(s1.unread - s0.unread).toBe(3);
    expect(s1.unseen - s0.unseen).toBe(3);
  });

  it('opening the bell clears unseen but leaves unread, and later ones count again', async () => {
    const before = await state();
    const r = await agent.post('/api/notifications/seen').expect(200);
    expect(r.body).toMatchObject({ ok: true, unseen: 0, unread: before.unread });
    await new Promise((res) => setTimeout(res, 5));
    await send(1);
    const after = await state();
    expect(after.unseen).toBe(1);
    expect(after.unread).toBe(before.unread + 1);
  });

  it('reading one lowers unread and returns the new counts; read all clears it', async () => {
    const s = await state();
    const one = await agent.post('/api/notifications/read').send({ ids: [s.ids[0]] });
    expect([200, 201]).toContain(one.status);
    expect(one.body.unread).toBe(s.unread - 1);
    const all = await agent.post('/api/notifications/read').send({ ids: 'all' });
    expect(all.body.unread).toBe(0);
    expect((await state()).unread).toBe(0);
  });

  it('counts and marks only the active company', async () => {
    const [other] = await db.select().from(companies).where(ne(companies.id, seed.companyId)).limit(1);
    expect(other, 'a second company in the seed').toBeTruthy();
    const [elsewhere] = await send(1, other!.id);
    const s = await state();
    expect(s.unread).toBe(0);
    expect(s.ids).not.toContain(elsewhere!.id);
    // Marking it by id from this company does nothing.
    await agent.post('/api/notifications/read').send({ ids: [elsewhere!.id] });
    const [row] = await db.select().from(notifications).where(eq(notifications.id, elsewhere!.id));
    expect(row!.readAt).toBeNull();
  });
});

describe('notification cleanup', () => {
  it('deletes read alerts after 90 days and any alert after 180, and keeps the rest', async () => {
    const day = 86_400_000;
    const now = Date.now();
    const [fresh, oldRead, oldUnread, ancientUnread] = await send(4);
    const set = (id: string, ageDays: number, read: boolean) =>
      db
        .update(notifications)
        .set({ createdAt: new Date(now - ageDays * day), readAt: read ? new Date(now - ageDays * day) : null })
        .where(eq(notifications.id, id));
    await set(fresh.id, 10, true);
    await set(oldRead.id, 100, true);
    await set(oldUnread.id, 100, false);
    await set(ancientUnread.id, 200, false);
    const gone = await svc.prune(new Date(now));
    expect(gone).toBeGreaterThanOrEqual(2);
    const left = new Set((await db.select({ id: notifications.id }).from(notifications)).map((r) => r.id));
    expect(left.has(fresh.id)).toBe(true);
    expect(left.has(oldUnread.id)).toBe(true);
    expect(left.has(oldRead.id)).toBe(false);
    expect(left.has(ancientUnread.id)).toBe(false);
  });
});

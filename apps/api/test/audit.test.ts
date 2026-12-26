import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { and, eq, sql } from 'drizzle-orm';
import { DEFAULT_RULES, type AuditItem } from '@nova/shared';
import { newEmployee, resetInfra } from './setup';
import { createApp } from '../src/main';
import { seedDemo } from '../src/seed';
import { DB } from '../src/common/tokens';
import type { Db } from '../src/database/db';
import { auditEvents, memberships, orgUnits, users } from '../src/database/schema';

let app: INestApplication;
let db: Db;
let seed: Awaited<ReturnType<typeof seedDemo>> & { skipped: false };
const agents: Record<string, ReturnType<typeof request.agent>> = {};
const U = (who: string) => seed.users[`${who}@nova.test`];

async function as(who: string) {
  if (!agents[who]) {
    const ag = request.agent(app.getHttpServer());
    await ag.post('/api/auth/login').send({ email: `${who}@nova.test`, password: seed.password }).expect(200);
    agents[who] = ag;
  }
  return agents[who];
}
const record = async (who = 'gm', q: Record<string, string> = {}) =>
  (await (await as(who)).get('/api/audit').query(q).expect(200)).body as { items: AuditItem[]; nextCursor: string | null };
const last = async (who = 'gm') => (await record(who, { limit: '1' })).items[0];
const count = async () => (await db.select({ n: sql<number>`count(*)::int` }).from(auditEvents))[0].n;
const team = async (name: string) =>
  (await db.select().from(orgUnits).where(and(eq(orgUnits.name, name), eq(orgUnits.companyId, seed.companyId))))[0].id;
const placeOf = async (userId: string) =>
  (await db.select().from(memberships).where(and(eq(memberships.userId, userId), eq(memberships.isActive, true))))[0];

beforeAll(async () => {
  await resetInfra();
  app = await createApp();
  await app.init();
  db = app.get(DB);
  seed = (await seedDemo(db, 'audit-password-1')) as typeof seed;
});

afterAll(async () => {
  await app?.close();
});

describe('record of admin changes', () => {
  it('records a password reset without the password', async () => {
    await (await as('gm')).post(`/api/org/users/${U('hana')}/password`).send({ password: 'a-brand-new-secret' }).expect(201);
    const e = await last();
    expect(e).toMatchObject({ type: 'PASSWORD_RESET', actor: { id: U('gm') }, subject: { id: U('hana') }, data: {} });
    const rows = await db.select().from(auditEvents);
    expect(JSON.stringify(rows)).not.toContain('a-brand-new-secret');
  });

  it('records edited details with old and new values, and nothing when nothing changed', async () => {
    const gm = await as('gm');
    const [was] = await db.select().from(users).where(eq(users.id, U('hana')));
    await gm.patch(`/api/org/users/${U('hana')}`).send({ name: was.name, email: was.email, phone: '+20 100 555 0101' }).expect(200);
    expect(await last()).toMatchObject({ type: 'LOGIN_CHANGED', data: { changes: [{ field: 'phone', from: was.phone, to: '+20 100 555 0101' }] } });
    const n = await count();
    await gm.patch(`/api/org/users/${U('hana')}`).send({ name: was.name, email: was.email, phone: '+20 100 555 0101' }).expect(200);
    expect(await count()).toBe(n);
  });

  it('records a login turned off and on, once each', async () => {
    const gm = await as('gm');
    await gm.post(`/api/org/users/${U('hana')}/active`).send({ active: false, handover: 'TEAM' }).expect(201);
    expect(await last()).toMatchObject({ type: 'LOGIN_OFF', subject: { id: U('hana') } });
    const n = await count();
    await gm.post(`/api/org/users/${U('hana')}/active`).send({ active: false, handover: 'TEAM' }).expect(201);
    expect(await count()).toBe(n);
    await gm.post(`/api/org/users/${U('hana')}/active`).send({ active: true }).expect(201);
    expect(await last()).toMatchObject({ type: 'LOGIN_ON' });
  });

  it('records a new login, a second role, a move and a removed role', async () => {
    const gm = await as('gm');
    const t3 = await team('Team 3');
    const root = (await db.select().from(orgUnits).where(and(eq(orgUnits.companyId, seed.companyId), sql`parent_id is null`)))[0];
    const { body: u } = await gm
      .post('/api/org/users')
      .send({ employeeId: await newEmployee(db, seed.companyId, 'Laila Test'), email: 'laila@nova.test', password: 'laila-password-1', orgUnitId: t3, role: 'SALESMAN' })
      .expect(201);
    expect(await last()).toMatchObject({ type: 'LOGIN_CREATED', subject: { name: 'Laila Test' }, data: { role: 'SALESMAN', unit: 'Team 3' } });

    const second = { userId: u.id, companyId: seed.companyId, orgUnitId: root.id, role: 'OPERATIONS' };
    const { body: m } = await gm.post('/api/org/memberships').send(second).expect(201);
    expect(await last()).toMatchObject({ type: 'ROLE_GIVEN', data: { role: 'OPERATIONS', unit: root.name } });
    const n = await count();
    await gm.post('/api/org/memberships').send(second).expect(201);
    expect(await count(), 'giving a role they already have is not a change').toBe(n);

    await gm.delete(`/api/org/memberships/${m.id}`).expect(200);
    expect(await last()).toMatchObject({ type: 'ROLE_REMOVED', data: { role: 'OPERATIONS', unit: root.name } });

    const place = await placeOf(u.id);
    await gm.patch(`/api/org/memberships/${place.id}`).send({ orgUnitId: await team('Team 1'), role: 'SALESMAN' }).expect(200);
    expect(await last()).toMatchObject({ type: 'ROLE_MOVED', data: { role: 'SALESMAN', unit: 'Team 1', fromRole: 'SALESMAN', fromUnit: 'Team 3' } });
  });

  it('leaves neither a login nor a line when the placement is refused', async () => {
    const n = await count();
    await (await as('gm'))
      .post('/api/org/users')
      .send({ employeeId: await newEmployee(db, seed.companyId, 'Too High'), email: 'too.high@nova.test', password: 'too-high-password', orgUnitId: await team('Team 3'), role: 'GM' })
      .expect(403);
    expect(await count()).toBe(n);
    expect(await db.select().from(users).where(eq(users.email, 'too.high@nova.test'))).toHaveLength(0);
  });

  it('leaves the old place alone when a move is refused', async () => {
    const before = await placeOf(U('hana'));
    // The team already has a leader.
    await (await as('gm'))
      .patch(`/api/org/memberships/${before.id}`)
      .send({ orgUnitId: await team('Team 3'), role: 'TEAM_LEADER', handover: 'TEAM' })
      .expect(409);
    expect(await placeOf(U('hana'))).toEqual(before);
  });

  it('records only the rules that changed, and personal targets', async () => {
    const gm = await as('gm');
    const rules = { ...DEFAULT_RULES, clockMinutes: 20, alertRoles: [...DEFAULT_RULES.alertRoles].reverse() };
    await gm.put('/api/settings/rules').send(rules).expect(200);
    expect(await last()).toMatchObject({ type: 'RULES_CHANGED', subject: null, data: { changes: [{ field: 'clockMinutes', from: 15, to: 20 }] } });
    const n = await count();
    await gm.put('/api/settings/rules').send(rules).expect(200);
    expect(await count()).toBe(n);

    const target = { userId: U('youssef'), interestedPerDay: 6, meetingsPerWeek: 3 };
    await (await as('mahmoud')).put('/api/settings/targets').send(target).expect(200);
    expect(await last()).toMatchObject({ type: 'TARGET_SET', actor: { id: U('mahmoud') }, subject: { id: U('youssef') } });
    await gm.put('/api/settings/targets').send({ ...target, meetingsPerWeek: 4 }).expect(200);
    expect((await last()).data.changes).toEqual([{ field: 'meetingsPerWeek', from: 3, to: 4 }]);
    await gm.delete(`/api/settings/targets/${U('youssef')}`).expect(200);
    expect(await last()).toMatchObject({ type: 'TARGET_REMOVED', subject: { id: U('youssef') } });
  });

  it('records the org chart, and keeps the name of a removed unit', async () => {
    const gm = await as('gm');
    const [sales] = await db.select().from(orgUnits).where(and(eq(orgUnits.companyId, seed.companyId), eq(orgUnits.name, 'Sales')));
    const { body: unit } = await gm.post('/api/org/units').send({ parentId: sales.id, kind: 'DEPARTMENT', name: 'Events' }).expect(201);
    await gm.patch(`/api/org/units/${unit.id}`).send({ name: 'Exhibitions' }).expect(200);
    await gm.delete(`/api/org/units/${unit.id}`).expect(200);
    const { items } = await record('gm', { group: 'ORG', limit: '3' });
    expect(items.map((e) => [e.type, e.data])).toEqual([
      ['UNIT_REMOVED', { unit: 'Exhibitions', kind: 'DEPARTMENT' }],
      ['UNIT_RENAMED', { unit: 'Exhibitions', fromUnit: 'Events', kind: 'DEPARTMENT' }],
      ['UNIT_ADDED', { unit: 'Events', kind: 'DEPARTMENT', under: 'Sales' }],
    ]);
  });

  it('shows a login shared by two companies in both, and group changes to the CEO only', async () => {
    const ceo = await as('ceo');
    const { body: other } = await ceo.post('/api/org/companies').send({ name: 'Audit Co', slug: 'audit-co' }).expect(201);
    expect(await last('ceo')).toMatchObject({ type: 'COMPANY_ADDED', data: { unit: 'Audit Co' } });
    expect((await record('gm', { group: 'ORG' })).items.some((e) => e.type === 'COMPANY_ADDED')).toBe(false);

    const [root] = await db.select().from(orgUnits).where(eq(orgUnits.companyId, other.id));
    await ceo.post('/api/org/memberships').send({ userId: U('rania'), companyId: other.id, orgUnitId: root.id, role: 'OPERATIONS' }).expect(201);
    expect((await last('gm')).data.role, 'a role in the other company stays there').not.toBe('OPERATIONS');
    await ceo.post(`/api/org/users/${U('rania')}/password`).send({ password: 'rania-password-2' }).expect(201);
    const rows = await db.select().from(auditEvents).where(and(eq(auditEvents.subjectId, U('rania')), eq(auditEvents.type, 'PASSWORD_RESET')));
    expect(rows.map((r) => r.companyId).sort()).toEqual([seed.companyId, other.id].sort());
    expect(await last('gm')).toMatchObject({ type: 'PASSWORD_RESET', actor: { id: U('ceo') } });
  });

  it('records a password and a phone people change themselves', async () => {
    const dina = await as('dina');
    await dina.patch('/api/profile/me').send({ phone: '+20 100 555 0202' }).expect(200);
    expect(await last()).toMatchObject({ type: 'LOGIN_CHANGED', actor: { id: U('dina') }, subject: { id: U('dina') } });
    await dina.post('/api/auth/password').send({ currentPassword: seed.password, newPassword: 'dina-password-22' }).expect(200);
    expect(await last()).toMatchObject({ type: 'PASSWORD_CHANGED', actor: { id: U('dina') } });
  });

  it('filters by kind and by name, and pages', async () => {
    const rules = await record('gm', { group: 'RULES' });
    expect(rules.items.length).toBeGreaterThan(0);
    expect(rules.items.every((e) => ['RULES_CHANGED', 'TARGET_SET', 'TARGET_REMOVED'].includes(e.type))).toBe(true);
    const laila = await record('gm', { q: 'laila' });
    expect(laila.items).toHaveLength(4);
    const first = await record('gm', { limit: '2' });
    const next = await record('gm', { limit: '2', cursor: first.nextCursor! });
    expect(Number(next.items[0].id)).toBeLessThan(Number(first.items[1].id));
  });

  it('is only for the GM and the CEO, and can’t be edited or deleted', async () => {
    for (const who of ['ops', 'finance', 'director', 'omar', 'youssef']) await (await as(who)).get('/api/audit').expect(403);
    await expect(db.update(auditEvents).set({ type: 'LOGIN_ON' })).rejects.toThrow();
    await expect(db.delete(auditEvents)).rejects.toThrow();
    await expect(db.execute(sql`truncate audit_events`)).rejects.toThrow();
  });
});

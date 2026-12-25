/**
 * QA suite for lead entry, import and Inventory. Each test is named after its case in
 * intake-inventory-test-plan.md. Tests assert the requirement, so a failing test is a bug, not a test to change.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { eq } from 'drizzle-orm';
import { resetInfra } from './setup';
import { campaign } from './campaigns';
import { createApp } from '../src/main';
import { ensureSuperAdmin, seedDemo } from '../src/seed';
import { DB } from '../src/common/tokens';
import type { Db } from '../src/database/db';
import { clients, developers, projects } from '../src/database/schema';

let app: INestApplication;
let db: Db;
let seed: Awaited<ReturnType<typeof seedDemo>> & { skipped: false };
const agents: Record<string, ReturnType<typeof request.agent>> = {};

async function as(who: string) {
  const email = `${who}@nova.test`;
  if (!agents[email]) {
    const ag = request.agent(app.getHttpServer());
    const r = await ag.post('/api/auth/login').send({ email, password: seed.password });
    expect(r.status, `login ${email}`).toBe(200);
    if (who === 'admin') await ag.put('/api/auth/company').send({ companyId: seed.companyId });
    agents[email] = ag;
  }
  return agents[email];
}

beforeAll(async () => {
  await resetInfra();
  app = await createApp();
  await app.init();
  db = app.get(DB);
  seed = (await seedDemo(db, 'qa-inv-password-1')) as typeof seed;
  await ensureSuperAdmin(db, seed.password);
});

afterAll(async () => {
  await app?.close();
});

// ---------------------------------------------------------------------------------------------
describe('A/B. Lead entry and import', () => {
  it('LE-06 only Operations adds or imports leads; managers cannot (Ahmed, 19 Dec)', async () => {
    const campaignId = await campaign('HOTLINE');
    const one = (n: number) => ({ phone: `0107777${String(1000 + n)}`, clientName: `Rule ${n}`, campaignId });
    await (await as('ops')).post('/api/leads').send(one(1)).expect(201);
    const allowed: string[] = [];
    for (const [i, who] of ['ceo', 'admin', 'gm', 'director', 'omar', 'mahmoud'].entries()) {
      const ag = await as(who);
      if ((await ag.post('/api/leads').send(one(10 + i))).status !== 403) allowed.push(`${who} add`);
      if ((await ag.post('/api/leads/bulk').send({ rows: [one(20 + i)] })).status !== 403) allowed.push(`${who} import`);
    }
    expect(allowed, `managers still allowed: ${allowed.join(', ')}`).toEqual([]);
  });

  it('IM-03 a bad row in the middle does not stop the others', async () => {
    const r = await (await as('ops'))
      .post('/api/leads/bulk')
      .send({ rows: [
        { phone: '01077770002', clientName: 'Row One', campaignId: await campaign('EVENT') },
        { phone: '12', clientName: 'Row Two', campaignId: await campaign('EVENT') },
        { phone: '01077770003', clientName: 'Row Three', campaignId: await campaign('EVENT') },
      ] })
      .expect(201);
    expect(r.body.map((x: { error?: string }) => !!x.error)).toEqual([false, true, false]);
  });

  it('IM-04 a phone whose leading 0 was dropped by Excel is the same client', async () => {
    const ops = await as('ops');
    await ops.post('/api/leads').send({ phone: '01004821999', clientName: 'Excel Zero', campaignId: await campaign('FACEBOOK') }).expect(201);
    const r = await ops.post('/api/leads/bulk').send({ rows: [{ phone: '1004821999', clientName: 'Excel Zero', campaignId: await campaign('FACEBOOK') }] }).expect(201);
    expect(r.body[0].error ?? null).toBeNull();
    const rows = await db.select().from(clients).where(eq(clients.name, 'Excel Zero'));
    expect(rows.length, `phones stored: ${rows.map((c) => c.phone).join(', ')}`).toBe(1);
  });

  it('IM-10 roles that cannot add leads cannot import', async () => {
    for (const who of ['youssef', 'finance']) {
      const r = await (await as(who)).post('/api/leads/bulk').send({ rows: [{ phone: '01077770009', clientName: 'Nope', campaignId: await campaign('OTHER') }] });
      expect(r.status, who).toBe(403);
    }
  });

  it('IM-11 the same phone twice in one file gives one client with two requests', async () => {
    const r = await (await as('ops'))
      .post('/api/leads/bulk')
      .send({ rows: [
        { phone: '01077770010', clientName: 'Twice', campaignId: await campaign('EVENT'), propertyType: 'APARTMENT' },
        { phone: '+201077770010', clientName: 'Twice', campaignId: await campaign('EVENT'), propertyType: 'VILLA' },
      ] })
      .expect(201);
    expect(r.body.every((x: { id?: string }) => x.id)).toBe(true);
    expect(await db.select().from(clients).where(eq(clients.name, 'Twice'))).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------------------------
describe('C. Inventory', () => {
  let devId = '';
  let projectId = '';
  let propId = '';

  it('IV-02 every editor role can add at each level', async () => {
    const ops = await as('ops');
    devId = (await ops.post('/api/inventory/developers').send({ name: 'QA Developer' }).expect(201)).body.id;
    projectId = (await ops.post('/api/inventory/projects').send({ developerId: devId, name: 'QA Project', deliveryYear: 2028 }).expect(201)).body.id;
    propId = (
      await ops.post('/api/inventory/properties').send({ projectId, code: 'A-101', propertyType: 'APARTMENT', price: 3_000_000, areaSqm: 120 }).expect(201)
    ).body.id;
    for (const [i, who] of ['gm', 'ceo', 'admin'].entries()) {
      const r = await (await as(who)).post('/api/inventory/properties').send({ projectId, code: `E-${i}`, propertyType: 'VILLA', price: 9_000_000 });
      expect(r.status, `${who}: ${JSON.stringify(r.body)}`).toBe(201);
    }
  });

  it('IV-03 viewers (Director included, per Ahmed) can read but not change anything', async () => {
    for (const who of ['director', 'omar', 'mahmoud', 'youssef', 'finance']) {
      const ag = await as(who);
      expect((await ag.get('/api/inventory/developers')).status, who).toBe(200);
      expect((await ag.get('/api/inventory/properties')).status, who).toBe(200);
      expect((await ag.post('/api/inventory/developers').send({ name: `By ${who}` })).status, who).toBe(403);
      expect((await ag.patch(`/api/inventory/projects/${projectId}`).send({ name: 'Hacked' })).status, who).toBe(403);
      expect((await ag.patch(`/api/inventory/properties/${propId}`).send({ price: 1 })).status, who).toBe(403);
      expect((await ag.delete(`/api/inventory/properties/${propId}`)).status, who).toBe(403);
    }
  });

  it('IV-01/09 counts and "price from" follow the properties', async () => {
    const ops = await as('ops');
    await ops.post('/api/inventory/properties').send({ projectId, code: 'A-102', propertyType: 'APARTMENT', price: 2_500_000, status: 'SOLD' }).expect(201);
    const d = (await ops.get('/api/inventory/developers').expect(200)).body.items.find((x: { id: string }) => x.id === devId);
    expect(d).toMatchObject({ projects: 1, properties: 5, available: 4, sold: 1 });
    const p = (await ops.get(`/api/inventory/projects?developerId=${devId}`).expect(200)).body.items[0];
    expect(p.priceFrom).toBe(3_000_000); // the sold 2.5M unit does not count
  });

  it('IV-04 duplicates are refused even with different letter case or extra spaces', async () => {
    const ops = await as('ops');
    await ops.post('/api/inventory/developers').send({ name: 'QA Developer' }).expect(409);
    const checks: Array<[string, Promise<{ status: number }>]> = [
      ['developer "qa developer" next to "QA Developer"', ops.post('/api/inventory/developers').send({ name: 'qa developer' })],
      ['developer "QA  Developer" (two spaces)', ops.post('/api/inventory/developers').send({ name: 'QA  Developer' })],
      ['project "qa project" next to "QA Project"', ops.post('/api/inventory/projects').send({ developerId: devId, name: 'qa project' })],
      ['property code "a-101" next to "A-101"', ops.post('/api/inventory/properties').send({ projectId, code: 'a-101', propertyType: 'APARTMENT', price: 1 })],
    ];
    const accepted: string[] = [];
    for (const [label, p] of checks) if ((await p).status !== 409) accepted.push(label);
    expect(accepted, `accepted as new: ${accepted.join('; ')}`).toEqual([]);
  });

  it('IV-05 a developer or project with children cannot be deleted', async () => {
    const ops = await as('ops');
    await ops.delete(`/api/inventory/developers/${devId}`).expect(409);
    await ops.delete(`/api/inventory/projects/${projectId}`).expect(409);
  });

  it('IV-06 another company’s inventory is invisible and cannot be used or changed', async () => {
    const [other] = await db.insert(developers).values({ companyId: seed.otherCompanyId, name: 'Other Co Dev' }).returning();
    const [otherProj] = await db.insert(projects).values({ companyId: seed.otherCompanyId, developerId: other.id, name: 'Other Co Project' }).returning();
    const ops = await as('ops');
    const list = (await ops.get('/api/inventory/developers').expect(200)).body.items;
    expect(list.some((d: { id: string }) => d.id === other.id)).toBe(false);
    await ops.post('/api/inventory/projects').send({ developerId: other.id, name: 'Sneaky' }).expect(400);
    await ops.post('/api/inventory/properties').send({ projectId: otherProj.id, code: 'S1', propertyType: 'VILLA', price: 1 }).expect(400);
    await ops.patch(`/api/inventory/developers/${other.id}`).send({ name: 'Renamed' }).expect(404);
    await ops.patch(`/api/inventory/projects/${projectId}`).send({ developerId: other.id }).expect(400);
    const del = await ops.delete(`/api/inventory/developers/${other.id}`);
    expect(del.status, 'deleting another company’s developer should look like it does not exist').toBe(404);
  });

  it('IV-07 bad values are refused', async () => {
    const ops = await as('ops');
    for (const body of [
      { projectId, code: 'V1', propertyType: 'VILLA', price: 0 },
      { projectId, code: 'V2', propertyType: 'VILLA', price: 1, floor: 999 },
      { projectId, code: 'V3', propertyType: 'VILLA', price: 1, status: 'GONE' },
      { projectId, code: '   ', propertyType: 'VILLA', price: 1 },
    ]) {
      expect((await ops.post('/api/inventory/properties').send(body)).status, JSON.stringify(body)).toBe(400);
    }
    expect((await ops.post('/api/inventory/developers').send({ name: '   ' })).status, 'blank developer name').toBe(400);
  });

  it('IV-08 filters and search', async () => {
    const ops = await as('ops');
    // Remove any case-variant duplicate that IV-04 may have let in.
    for (const p of (await ops.get(`/api/inventory/properties?projectId=${projectId}`)).body.items as Array<{ id: string; code: string }>) {
      if (p.code === 'a-101') await ops.delete(`/api/inventory/properties/${p.id}`);
    }
    const all = (await ops.get(`/api/inventory/properties?projectId=${projectId}`).expect(200)).body.items;
    expect(all).toHaveLength(5);
    expect((await ops.get(`/api/inventory/properties?projectId=${projectId}&status=SOLD`).expect(200)).body.items).toHaveLength(1);
    expect((await ops.get(`/api/inventory/properties?developerId=${devId}&propertyType=VILLA`).expect(200)).body.items).toHaveLength(3);
    expect((await ops.get('/api/inventory/properties?q=A-10').expect(200)).body.items.map((p: { code: string }) => p.code).sort()).toEqual(['A-101', 'A-102']);
    expect((await ops.get('/api/inventory/properties?q=100%25').expect(200)).status).toBe(200);
  });

  it('IV-02b editors can edit and delete bottom-up', async () => {
    const ops = await as('ops');
    await ops.patch(`/api/inventory/properties/${propId}`).send({ price: 3_100_000, status: 'RESERVED' }).expect(200);
    const props = (await ops.get(`/api/inventory/properties?projectId=${projectId}`)).body.items as Array<{ id: string }>;
    for (const p of props) await ops.delete(`/api/inventory/properties/${p.id}`).expect(200);
    await ops.delete(`/api/inventory/projects/${projectId}`).expect(200);
    for (const p of (await ops.get(`/api/inventory/projects?developerId=${devId}`)).body.items as Array<{ id: string }>) {
      await ops.delete(`/api/inventory/projects/${p.id}`).expect(200);
    }
    await ops.delete(`/api/inventory/developers/${devId}`).expect(200);
  });

// ---------------------------------------------------------------------------------------------
describe('D. Deals and inventory (Ahmed: unit status updates automatically)', () => {
  const U = (w: string) => seed.users[`${w}@nova.test`];
  async function leadWithYoussef(phone: string) {
    const id = (await (await as('ops')).post('/api/leads').send({ phone, clientName: 'Deal Unit', campaignId: await campaign('HOTLINE') }).expect(201)).body.id;
    await (await as('ops')).post(`/api/leads/${id}/assign`).send({ toUserId: U('omar') }).expect(201);
    await (await as('omar')).post(`/api/leads/${id}/assign`).send({ toUserId: U('mahmoud') }).expect(201);
    await (await as('mahmoud')).post(`/api/leads/${id}/assign`).send({ toUserId: U('youssef') }).expect(201);
    return id as string;
  }
  async function pages() {
    const ids: string[] = [];
    for (let i = 0; i < 5; i++) {
      const r = await (await as('youssef')).post('/api/attachments').attach('file', Buffer.from(`%PDF-1.4 ${i}`), { filename: `p${i}.pdf`, contentType: 'application/pdf' });
      ids.push(r.body.id);
    }
    return ids;
  }
  async function unit(code: string) {
    const ops = await as('ops');
    const dev = (await ops.post('/api/inventory/developers').send({ name: `Deal Dev ${code}` }).expect(201)).body.id;
    const proj = (await ops.post('/api/inventory/projects').send({ developerId: dev, name: `Deal Proj ${code}` }).expect(201)).body.id;
    return (await ops.post('/api/inventory/properties').send({ projectId: proj, code, propertyType: 'APARTMENT', price: 5_000_000 }).expect(201)).body.id as string;
  }
  const statusOf = async (pid: string) =>
    ((await (await as('ops')).get('/api/inventory/properties')).body.items as Array<{ id: string; status: string }>).find((p) => p.id === pid)?.status;

  it('IV-12 a Reservation picked from inventory marks the unit Reserved; a Done deal marks it Sold', async () => {
    const pid = await unit('DU-1');
    const lead = await leadWithYoussef('01088880001');
    const r = await (await as('youssef'))
      .post(`/api/leads/${lead}/actions`)
      .send({ action: 'RESERVATION', deal: { unit: 'DU-1', value: 5_000_000, propertyId: pid }, contractAttachmentIds: await pages() });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(await statusOf(pid), 'after Reservation').toBe('RESERVED');
    const r2 = await (await as('youssef'))
      .post(`/api/leads/${lead}/actions`)
      .send({ action: 'DONE_DEAL', deal: { unit: 'DU-1', value: 5_000_000, propertyId: pid }, contractAttachmentIds: await pages() });
    expect(r2.status, JSON.stringify(r2.body)).toBe(201);
    expect(await statusOf(pid), 'after Done deal').toBe('SOLD');
  });

  it('IV-13 a unit that is already sold cannot be used for another deal', async () => {
    const pid = await unit('DU-2');
    const a = await leadWithYoussef('01088880002');
    await (await as('youssef'))
      .post(`/api/leads/${a}/actions`)
      .send({ action: 'DONE_DEAL', deal: { unit: 'DU-2', value: 5_000_000, propertyId: pid }, contractAttachmentIds: await pages() })
      .expect(201);
    const b = await leadWithYoussef('01088880003');
    const r = await (await as('youssef'))
      .post(`/api/leads/${b}/actions`)
      .send({ action: 'RESERVATION', deal: { unit: 'DU-2', value: 5_000_000, propertyId: pid }, contractAttachmentIds: await pages() });
    expect([400, 409], `second deal on a sold unit returned ${r.status}`).toContain(r.status);
  });
});
});

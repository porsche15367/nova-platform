import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { resetInfra } from './setup';
import { createApp } from '../src/main';
import { seedDemo } from '../src/seed';
import { seedInventory } from '../src/demo/inventory';
import { DB } from '../src/common/tokens';
import type { Db } from '../src/database/db';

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
    agents[email] = ag;
  }
  return agents[email];
}

beforeAll(async () => {
  await resetInfra();
  app = await createApp();
  await app.init();
  db = app.get(DB);
  seed = (await seedDemo(db, 'inv-password-123')) as typeof seed;
});

afterAll(async () => {
  await app?.close();
});

describe('inventory: developer > project > property', () => {
  let devId = '';
  let projectId = '';
  let propertyId = '';

  it('lets Operations build the tree, and refuses a salesman', async () => {
    const ops = await as('ops');
    await (await as('youssef')).post('/api/inventory/developers').send({ name: 'Palm Hills' }).expect(403);

    const d = await ops.post('/api/inventory/developers').send({ name: 'Palm Hills' }).expect(201);
    devId = d.body.id;
    const p = await ops
      .post('/api/inventory/projects')
      .send({ developerId: devId, name: 'Badya', location: '6th of October', deliveryYear: 2028 })
      .expect(201);
    projectId = p.body.id;
    const u = await ops
      .post('/api/inventory/properties')
      .send({ projectId, code: 'B2-104', propertyType: 'APARTMENT', areaSqm: 120, rooms: 2, bathrooms: 2, price: 3_400_000, finishing: 'FULLY_FINISHED' })
      .expect(201);
    propertyId = u.body.id;
    expect(u.body.status).toBe('AVAILABLE');
  });

  it('refuses duplicates with a clear message', async () => {
    const ops = await as('ops');
    const d = await ops.post('/api/inventory/developers').send({ name: 'Palm Hills' }).expect(409);
    expect(d.body.message).toMatch(/already exists/);
    await ops.post('/api/inventory/projects').send({ developerId: devId, name: 'Badya' }).expect(409);
    await ops.post('/api/inventory/properties').send({ projectId, code: 'B2-104', propertyType: 'APARTMENT', price: 1 }).expect(409);
  });

  it('validates input', async () => {
    const ops = await as('ops');
    await ops.post('/api/inventory/properties').send({ projectId, code: 'X', propertyType: 'CASTLE', price: 1 }).expect(400);
    await ops.post('/api/inventory/properties').send({ projectId, code: 'X', propertyType: 'VILLA', price: -5 }).expect(400);
    await ops.post('/api/inventory/projects').send({ developerId: devId, name: 'Y', deliveryYear: 1800 }).expect(400);
  });

  it('shows the stock to everyone in the company, with counts and filters', async () => {
    const ops = await as('ops');
    await ops.post('/api/inventory/properties').send({ projectId, code: 'B2-105', propertyType: 'APARTMENT', price: 3_100_000, status: 'RESERVED' }).expect(201);
    const salesman = await as('youssef');
    const devs = await salesman.get('/api/inventory/developers').expect(200);
    expect(devs.body.items).toEqual([expect.objectContaining({ name: 'Palm Hills', projects: 1, properties: 2, available: 1, reserved: 1, sold: 0 })]);
    const projects = await salesman.get('/api/inventory/projects').query({ developerId: devId }).expect(200);
    expect(projects.body.items[0]).toMatchObject({ name: 'Badya', developerName: 'Palm Hills', available: 1, priceFrom: 3_400_000 });
    const available = await salesman.get('/api/inventory/properties').query({ projectId, status: 'AVAILABLE' }).expect(200);
    expect(available.body.items.map((u: { code: string }) => u.code)).toEqual(['B2-104']);
    const search = await salesman.get('/api/inventory/properties').query({ q: 'badya' }).expect(200);
    expect(search.body.items).toHaveLength(2);
  });

  it('updates a property, and its status shows in the counts', async () => {
    const ops = await as('ops');
    const r = await ops.patch(`/api/inventory/properties/${propertyId}`).send({ status: 'SOLD', price: 3_500_000 }).expect(200);
    expect(r.body).toMatchObject({ status: 'SOLD', price: 3_500_000 });
    const devs = await ops.get('/api/inventory/developers').expect(200);
    expect(devs.body.items[0]).toMatchObject({ available: 0, reserved: 1, sold: 1 });
    await (await as('youssef')).patch(`/api/inventory/properties/${propertyId}`).send({ status: 'AVAILABLE' }).expect(403);
  });

  it('deletes only from the bottom up', async () => {
    const gm = await as('gm');
    await gm.delete(`/api/inventory/developers/${devId}`).expect(409);
    await gm.delete(`/api/inventory/projects/${projectId}`).expect(409);
    const units = (await gm.get('/api/inventory/properties').query({ projectId }).expect(200)).body.items as Array<{ id: string }>;
    for (const u of units) await gm.delete(`/api/inventory/properties/${u.id}`).expect(200);
    await gm.delete(`/api/inventory/projects/${projectId}`).expect(200);
    await gm.delete(`/api/inventory/developers/${devId}`).expect(200);
    expect((await gm.get('/api/inventory/developers').expect(200)).body.items).toEqual([]);
  });

  it('keeps each company’s stock to itself', async () => {
    const stock = await seedInventory(db);
    expect(stock.skipped).toBe(false);
    const ceo = await as('ceo');
    await ceo.put('/api/auth/company').send({ companyId: seed.otherCompanyId });
    expect((await ceo.get('/api/inventory/developers').expect(200)).body.items).toEqual([]);
    const someProject = (await (await as('ops')).get('/api/inventory/projects').expect(200)).body.items[0];
    await ceo.post('/api/inventory/properties').send({ projectId: someProject.id, code: 'Z-1', propertyType: 'VILLA', price: 1 }).expect(400);
    await ceo.put('/api/auth/company').send({ companyId: seed.companyId });
    expect((await ceo.get('/api/inventory/developers').expect(200)).body.items.length).toBe(7);
  });
});

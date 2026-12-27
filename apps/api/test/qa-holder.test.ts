/**
 * Who holds a reserved or sold unit. Each viewer sees only the deals they could already see in Deals:
 * company-wide roles and Finance see every holder, a team leader sees their team's, and a salesman sees only their own.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { resetInfra } from './setup';
import { campaign } from './campaigns';
import { createApp } from '../src/main';
import { seedDemo } from '../src/seed';
import { DB } from '../src/common/tokens';
import { eq } from 'drizzle-orm';
import { properties } from '../src/database/schema';
import type { Db } from '../src/database/db';

let app: INestApplication;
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

let phoneSeq = 0;
async function newLead() {
  phoneSeq += 1;
  const r = await (await as('ops'))
    .post('/api/leads')
    .send({ phone: `0108${String(1000000 + phoneSeq).slice(-7)}`, clientName: `Holder Client ${phoneSeq}`, campaignId: await campaign('FACEBOOK'), propertyType: 'APARTMENT' });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body.id as string;
}

async function routeDown(id: string, salesman = 'youssef', sm = 'omar', tl = 'mahmoud') {
  for (const [by, to] of [
    ['ops', sm],
    [sm, tl],
    [tl, salesman],
  ]) {
    const r = await (await as(by)).post(`/api/leads/${id}/assign`).send({ toUserId: U(to) });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
  }
}

async function uploadPages(who: string, n = 5) {
  const ids: string[] = [];
  for (let i = 0; i < n; i++) {
    const r = await (await as(who))
      .post('/api/attachments')
      .attach('file', Buffer.from(`%PDF-1.4 page ${i}`), { filename: `page${i + 1}.pdf`, contentType: 'application/pdf' });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    ids.push(r.body.id);
  }
  return ids;
}

const holder = async (who: string, unit: string) => (await as(who)).get(`/api/inventory/properties/${unit}/holder`);

beforeAll(async () => {
  await resetInfra();
  app = await createApp();
  await app.init();
  seed = (await seedDemo(app.get(DB), 'holder-password-123')) as typeof seed;
});

afterAll(async () => {
  await app?.close();
});

describe('QA: who holds a unit (PR 14)', () => {
  let unit = '';
  let lead = '';
  let deal = '';
  beforeAll(async () => {
    const ops = await as('ops');
    const dev = (await ops.post('/api/inventory/developers').send({ name: 'QA Holder Dev' }).expect(201)).body.id;
    const proj = (await ops.post('/api/inventory/projects').send({ developerId: dev, name: 'QA Holder Project' }).expect(201)).body.id;
    unit = (await ops.post('/api/inventory/properties').send({ projectId: proj, code: 'QH-1', propertyType: 'APARTMENT', price: 3_000_000 }).expect(201)).body.id;
    lead = await newLead();
    await routeDown(lead);
    deal = (await (await as('youssef')).post(`/api/leads/${lead}/actions`)
      .send({ action: 'RESERVATION', deal: { propertyId: unit, value: 2_900_000 }, contractAttachmentIds: await uploadPages('youssef') }).expect(201)).body.dealId;
  });

  it('PH-01 bad ids: malformed 400, unknown 404', async () => {
    expect((await (await as('gm')).get('/api/inventory/properties/not-a-uuid/holder')).status).toBe(400);
    expect((await holder('gm', '00000000-0000-4000-8000-000000000000')).status).toBe(404);
  });

  it('PH-02 another company never sees the unit or its holder', async () => {
    const ceo = await as('ceo');
    const c = await ceo.post('/api/org/companies').send({ name: 'Holder Other Co', slug: `holder-other-${Date.now()}` });
    expect(c.status).toBe(201);
    await ceo.put('/api/auth/company').send({ companyId: c.body.id });
    const r = await ceo.get(`/api/inventory/properties/${unit}/holder`);
    expect([403, 404]).toContain(r.status);
    await ceo.put('/api/auth/company').send({ companyId: seed.companyId });
  });

  it('PH-03 Director and the lead’s own SM and TL see the holder; their names and the client are right', async () => {
    for (const who of ['director', 'omar', 'mahmoud']) {
      const r = await holder(who, unit);
      expect(r.body.holder, who).toMatchObject({ dealId: deal, salesmanName: 'Youssef Magdy', value: 2_900_000 });
    }
  });

  it('PH-04 a held unit: price edits go through, status change is refused (409) unless released; a release is in the lead history', async () => {
    const ops = await as('ops');
    expect((await ops.patch(`/api/inventory/properties/${unit}`).send({ price: 3_100_000 })).status).toBe(200);
    expect((await (await as('youssef')).patch(`/api/inventory/properties/${unit}`).send({ status: 'AVAILABLE', releaseLiveDeal: true })).status, 'salesman').toBe(403);
    expect((await ops.patch(`/api/inventory/properties/${unit}`).send({ status: 'AVAILABLE' })).status).toBe(409);
    expect((await ops.patch(`/api/inventory/properties/${unit}`).send({ status: 'SOLD' })).status, 'reserved -> sold by hand').toBe(409);
    expect((await ops.delete(`/api/inventory/properties/${unit}`)).status, 'delete a held unit').not.toBe(200);
    expect((await ops.patch(`/api/inventory/properties/${unit}`).send({ status: 'AVAILABLE', releaseLiveDeal: true })).status, 'no reason').toBe(400);
    expect((await ops.patch(`/api/inventory/properties/${unit}`).send({ status: 'AVAILABLE', releaseLiveDeal: true, releaseReason: '   ' })).status, 'blank reason').toBe(400);
    expect((await ops.patch(`/api/inventory/properties/${unit}`).send({ status: 'AVAILABLE', releaseReason: 'Client withdrew.' })).status, 'reason without release flag').toBe(409);
    const r = await ops.patch(`/api/inventory/properties/${unit}`).send({ status: 'AVAILABLE', releaseLiveDeal: true, releaseReason: 'Client withdrew by phone.' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    for (const [who, n] of Object.entries({ finance: 1, youssef: 1, mahmoud: 1, omar: 0, mona: 0, gm: 0 })) {
      const items = (await (await as(who)).get('/api/notifications?limit=50').expect(200)).body.items.filter((x: { type: string; leadId: string }) => x.type === 'UNIT_RELEASED' && x.leadId === lead);
      expect(items.length, who).toBe(n);
      if (who === 'finance') console.log('PH-04 alert', JSON.stringify({ title: items[0].title, body: items[0].body, urgent: items[0].urgent }));
    }
    const d = (await (await as('finance')).get('/api/deals').expect(200)).body.items.find((x: { id: string }) => x.id === deal);
    expect(d.unitReleased, 'deal flagged in Deals').toMatchObject({ reason: 'Client withdrew by phone.', by: expect.any(String) });
    const hist = (await (await as('gm')).get(`/api/leads/${lead}`).expect(200)).body.history;
    const ev = hist.find((h: { type: string }) => h.type === 'UNIT_RELEASED');
    expect(ev, JSON.stringify(hist.map((h: { type: string }) => h.type))).toBeTruthy();
    console.log('PH-04 history entry', JSON.stringify(ev));
  });

  it('PH-05 after a release, another client can’t take the unit until Finance cancels; the same lead can still close', async () => {
    const l2 = await newLead();
    await routeDown(l2, 'mona');
    const tryMona = async () => (await as('mona')).post(`/api/leads/${l2}/actions`)
      .send({ action: 'RESERVATION', deal: { propertyId: unit, value: 3_000_000 }, contractAttachmentIds: await uploadPages('mona') });
    const blocked = await tryMona();
    expect(blocked.status, JSON.stringify(blocked.body)).toBe(409);
    console.log('PH-05 message', blocked.body.message);
    const picker = (await (await as('mona')).get(`/api/inventory/properties?forLead=${l2}`).expect(200)).body.items.map((p: { id: string }) => p.id);
    expect(picker, 'not offered in the deal picker').not.toContain(unit);
    const done = await (await as('youssef')).post(`/api/leads/${lead}/actions`)
      .send({ action: 'DONE_DEAL', deal: { propertyId: unit, value: 2_950_000 }, contractAttachmentIds: await uploadPages('youssef') });
    expect(done.status, 'same lead closes: ' + JSON.stringify(done.body)).toBe(201);
    const fin = await as('finance');
    for (const id of [done.body.dealId, deal]) await fin.put(`/api/deals/${id}/status`).send({ status: 'CANCELLED', reason: 'The client changed their mind' }).expect(200);
    const ok = await tryMona();
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    expect((await holder('ops', unit)).body.holder?.salesmanName).toBe('Mona Ashraf');
  });
});

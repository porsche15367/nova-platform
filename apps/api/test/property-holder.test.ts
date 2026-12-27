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

describe('inventory: who holds a unit', () => {
  let proj = '';
  let unit = '';
  let reservation = '';
  let lead = '';

  beforeAll(async () => {
    const ops = await as('ops');
    const dev = (await ops.post('/api/inventory/developers').send({ name: 'Holder Dev' }).expect(201)).body.id;
    proj = (await ops.post('/api/inventory/projects').send({ developerId: dev, name: 'Holder Project' }).expect(201)).body.id;
    unit = (await ops.post('/api/inventory/properties').send({ projectId: proj, code: 'H-1', propertyType: 'APARTMENT', price: 5_000_000 }).expect(201))
      .body.id;
  });

  it('an available unit has no holder', async () => {
    const r = await holder('ops', unit);
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ holder: null, elsewhere: false, otherLiveDeals: 0 });
  });

  it('a reservation shows its client, salesman and lead to company-wide roles, Finance and the team', async () => {
    lead = await newLead();
    await routeDown(lead);
    const res = await (await as('youssef'))
      .post(`/api/leads/${lead}/actions`)
      .send({ action: 'RESERVATION', deal: { propertyId: unit, value: 4_900_000 }, contractAttachmentIds: await uploadPages('youssef') })
      .expect(201);
    reservation = res.body.dealId;

    for (const who of ['ops', 'gm', 'director', 'ceo', 'omar', 'mahmoud']) {
      const r = await holder(who, unit);
      expect(r.status, who).toBe(200);
      expect(r.body.holder, who).toMatchObject({
        dealId: reservation,
        kind: 'RESERVATION',
        value: 4_900_000,
        financeStatus: 'SENT_TO_FINANCE',
        leadId: lead,
        canOpenLead: true,
        clientName: expect.stringMatching(/^Holder Client/),
        salesmanName: 'Youssef Magdy',
      });
    }
    // Finance sees the deal but doesn't open leads.
    const fin = await holder('finance', unit);
    expect(fin.body.holder).toMatchObject({ dealId: reservation, canOpenLead: false });
  });

  it('another team sees only that a deal elsewhere holds it', async () => {
    for (const who of ['hady', 'nadia', 'tarek']) {
      const r = await holder(who, unit);
      expect(r.status, who).toBe(200);
      expect(r.body, who).toEqual({ holder: null, elsewhere: true, otherLiveDeals: 0 });
    }
  });

  it('a salesman never learns who else holds a unit, but sees their own deal', async () => {
    for (const who of ['mona', 'karim']) {
      const r = await holder(who, unit);
      expect(r.status, who).toBe(200);
      expect(r.body, who).toEqual({ holder: null, elsewhere: false, otherLiveDeals: 0 });
    }
    const own = await holder('youssef', unit);
    expect(own.body.holder).toMatchObject({ dealId: reservation, salesmanName: 'Youssef Magdy' });
  });

  it('a done deal outranks the reservation it grew from', async () => {
    const done = await (await as('youssef'))
      .post(`/api/leads/${lead}/actions`)
      .send({ action: 'DONE_DEAL', deal: { propertyId: unit, value: 4_800_000 }, contractAttachmentIds: await uploadPages('youssef') })
      .expect(201);
    const r = await holder('ops', unit);
    expect(r.body.holder).toMatchObject({ dealId: done.body.dealId, kind: 'DONE_DEAL', value: 4_800_000 });

    // Finance cancels the done deal: the reservation holds it again. Cancel that too: nobody does.
    const fin = await as('finance');
    await fin.put(`/api/deals/${done.body.dealId}/status`).send({ status: 'CANCELLED', reason: 'The client changed their mind' }).expect(200);
    expect((await holder('ops', unit)).body.holder).toMatchObject({ dealId: reservation, kind: 'RESERVATION' });
    await fin.put(`/api/deals/${reservation}/status`).send({ status: 'CANCELLED', reason: 'The client changed their mind' }).expect(200);
    expect((await holder('ops', unit)).body).toEqual({ holder: null, elsewhere: false, otherLiveDeals: 0 });
  });

  it('a unit marked sold by hand has no holder', async () => {
    const ops = await as('ops');
    const u = (await ops.post('/api/inventory/properties').send({ projectId: proj, code: 'H-2', propertyType: 'APARTMENT', price: 1, status: 'SOLD' }).expect(201)).body
      .id;
    expect((await holder('gm', u)).body).toEqual({ holder: null, elsewhere: false, otherLiveDeals: 0 });
  });

  it('refuses to change the status of a held unit unless the editor releases it, and logs the release', async () => {
    const ops = await as('ops');
    const u = (await ops.post('/api/inventory/properties').send({ projectId: proj, code: 'H-3', propertyType: 'APARTMENT', price: 2_000_000 }).expect(201)).body
      .id;
    const l = await newLead();
    await routeDown(l);
    await (await as('youssef'))
      .post(`/api/leads/${l}/actions`)
      .send({ action: 'RESERVATION', deal: { propertyId: u, value: 2_000_000 }, contractAttachmentIds: await uploadPages('youssef') })
      .expect(201);

    // Other edits are fine; a status change is refused while the deal stands.
    await ops.patch(`/api/inventory/properties/${u}`).send({ price: 2_100_000 }).expect(200);
    await ops.patch(`/api/inventory/properties/${u}`).send({ status: 'RESERVED' }).expect(200);
    for (const status of ['AVAILABLE', 'SOLD']) {
      const r = await ops.patch(`/api/inventory/properties/${u}`).send({ status });
      expect(r.status, status).toBe(409);
      expect(r.body.code).toBe('LIVE_DEAL');
    }
    await (await as('youssef')).patch(`/api/inventory/properties/${u}`).send({ status: 'AVAILABLE', releaseLiveDeal: true }).expect(403);
    const st = async () => (await ops.get(`/api/inventory/properties?projectId=${proj}&q=H-3`)).body.items[0].status;
    expect(await st()).toBe('RESERVED');

    // A release needs a reason.
    await ops.patch(`/api/inventory/properties/${u}`).send({ status: 'AVAILABLE', releaseLiveDeal: true }).expect(400);
    await ops.patch(`/api/inventory/properties/${u}`).send({ status: 'AVAILABLE', releaseLiveDeal: true, releaseReason: '  ' }).expect(400);
    expect(await st()).toBe('RESERVED');

    // Releasing it on purpose works and goes into the lead's history with the editor's name and reason.
    const reason = 'Developer pulled the unit';
    const typed = `${reason}.`; // a trailing full stop doesn't double up in the alert
    await ops.patch(`/api/inventory/properties/${u}`).send({ status: 'AVAILABLE', releaseLiveDeal: true, releaseReason: typed }).expect(200);
    expect(await st()).toBe('AVAILABLE');
    const lead = (await (await as('gm')).get(`/api/leads/${l}`).expect(200)).body;
    const ev = lead.history.find((e: { type: string }) => e.type === 'UNIT_RELEASED');
    expect(ev).toMatchObject({ actor: { name: 'Sara Farid' }, data: { code: 'H-3', from: 'RESERVED', to: 'AVAILABLE', kind: 'RESERVATION', reason: typed } });

    // Finance, the deal's salesman and their team leader are told; others aren't.
    const told = async (who: string) =>
      ((await (await as(who)).get('/api/notifications').expect(200)).body.items as Array<{ type: string; data: Record<string, unknown> }>).filter(
        (n) => n.type === 'UNIT_RELEASED' && n.data['code'] === 'H-3',
      );
    for (const who of ['finance', 'youssef', 'mahmoud']) {
      const n = await told(who);
      expect(n, who).toHaveLength(1);
      expect(n[0].data, who).toMatchObject({ by: 'Sara Farid', reason, client: expect.stringMatching(/^Holder Client/) });
      expect((n[0] as unknown as { body: string }).body, who).toMatch(/^Developer pulled the unit\. The deal for Holder Client \d+ is still live and needs Finance to cancel it\.$/);
    }
    for (const who of ['mona', 'hady', 'ops']) expect(await told(who), who).toHaveLength(0);

    // Deals and Finance flags the deal.
    const deal = ((await (await as('finance')).get('/api/deals').expect(200)).body.items as Array<{ unit: string; unitReleased: unknown }>).find((d) => d.unit === 'H-3');
    expect(deal?.unitReleased).toMatchObject({ by: 'Sara Farid', reason: typed, at: expect.any(String) });
    const other = ((await (await as('finance')).get('/api/deals').expect(200)).body.items as Array<{ unit: string; unitReleased: unknown }>).find((d) => d.unit === 'H-1');
    expect(other?.unitReleased).toBeNull();
    // Another client can't take the released unit while the old deal is open, and doesn't see it in the picker.
    const l2 = await newLead();
    await routeDown(l2);
    const y = await as('youssef');
    expect((await y.get(`/api/inventory/properties?forLead=${l2}&projectId=${proj}&q=H-3`).expect(200)).body.items).toHaveLength(0);
    const second = await y
      .post(`/api/leads/${l2}/actions`)
      .send({ action: 'RESERVATION', deal: { propertyId: u, value: 2_000_000 }, contractAttachmentIds: await uploadPages('youssef') });
    expect(second.status, JSON.stringify(second.body)).toBe(409);
    expect(second.body.message).toMatch(/Ask Finance to cancel that deal first/);
    // The same client can still close on it.
    const done = await y
      .post(`/api/leads/${l}/actions`)
      .send({ action: 'DONE_DEAL', deal: { propertyId: u, value: 2_000_000 }, contractAttachmentIds: await uploadPages('youssef') });
    expect(done.status, JSON.stringify(done.body)).toBe(201);
    // Finance cancels the sale, and then the reservation that comes back: now the other client can reserve it.
    const fin = await as('finance');
    for (const kind of ['DONE_DEAL', 'RESERVATION']) {
      const live = (await fin.get('/api/deals').expect(200)).body.items.filter(
        (x: { unit: string; financeStatus: string }) => x.unit === 'H-3' && x.financeStatus !== 'CANCELLED',
      );
      expect(live.map((x: { kind: string }) => x.kind)).toEqual([kind]);
      await fin.put(`/api/deals/${live[0].id}/status`).send({ status: 'CANCELLED', reason: 'The client changed their mind' }).expect(200);
    }
    expect((await y.get(`/api/inventory/properties?forLead=${l2}&projectId=${proj}&q=H-3`).expect(200)).body.items).toHaveLength(1);
    await y
      .post(`/api/leads/${l2}/actions`)
      .send({ action: 'RESERVATION', deal: { propertyId: u, value: 2_000_000 }, contractAttachmentIds: await uploadPages('youssef') })
      .expect(201);
    // A unit nobody holds changes freely.
    await ops.patch(`/api/inventory/properties/${u}`).send({ status: 'SOLD' }).expect(409); // the reservation still stands
    await ops.patch(`/api/inventory/properties/${unit}`).send({ status: 'SOLD' }).expect(200);
    await ops.patch(`/api/inventory/properties/${unit}`).send({ status: 'AVAILABLE' }).expect(200);
  });

  it('refuses a unit in another company, and a bad id', async () => {
    await (await as('ops')).get(`/api/inventory/properties/00000000-0000-4000-8000-000000000000/holder`).expect(404);
    await (await as('ops')).get(`/api/inventory/properties/not-a-uuid/holder`).expect(400);
    // The CEO switches to the other company: the unit isn't there.
    const ceo = await as('ceo');
    await ceo.put('/api/auth/company').send({ companyId: seed.otherCompanyId }).expect(200);
    await ceo.get(`/api/inventory/properties/${unit}/holder`).expect(404);
    await ceo.put('/api/auth/company').send({ companyId: seed.companyId }).expect(200);
  });

  it('needs a signed-in user', async () => {
    await request(app.getHttpServer()).get(`/api/inventory/properties/${unit}/holder`).expect(401);
  });
});

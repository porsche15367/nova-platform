/**
 * A reservation that becomes a done deal is one sale: Finance's list, the filters, the counts and the dashboards show it
 * once, on the done deal. The reservation itself is kept, and comes back if the done deal is cancelled.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { INestApplication } from '@nestjs/common';
import type { DealItem, DealPage } from '@nova/shared';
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
  if (!agents[who]) {
    const ag = request.agent(app.getHttpServer());
    await ag.post('/api/auth/login').send({ email: `${who}@nova.test`, password: seed.password }).expect(200);
    agents[who] = ag;
  }
  return agents[who];
}

let seq = 0;
async function newLead(salesman = 'youssef') {
  seq += 1;
  const id = (
    await (await as('ops'))
      .post('/api/leads')
      .send({ phone: `0107${String(1000000 + seq)}`, clientName: `Sale Client ${seq}`, campaignId: await campaign('FACEBOOK'), propertyType: 'APARTMENT' })
      .expect(201)
  ).body.id as string;
  for (const [by, to] of [['ops', 'omar'], ['omar', 'mahmoud'], ['mahmoud', salesman]]) {
    await (await as(by)).post(`/api/leads/${id}/assign`).send({ toUserId: U(to) }).expect(201);
  }
  return id;
}

async function pages(who: string) {
  const ids: string[] = [];
  for (let i = 0; i < 5; i++) {
    const r = await (await as(who)).post('/api/attachments').attach('file', Buffer.from(`%PDF-1.4 page ${i}`), { filename: `p${i}.pdf`, contentType: 'application/pdf' });
    ids.push(r.body.id);
  }
  return ids;
}

async function sell(lead: string, action: 'RESERVATION' | 'DONE_DEAL', deal: Record<string, unknown>, who = 'youssef') {
  const r = await (await as(who)).post(`/api/leads/${lead}/actions`).send({ action, deal, contractAttachmentIds: await pages(who) });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body.dealId as string;
}

const list = async (who: string, q = '') => (await (await as(who)).get(`/api/deals?total=true${q}`).expect(200)).body as DealPage;
const find = (p: DealPage, id: string): DealItem | undefined => p.items.find((d) => d.id === id);
const setStatus = async (id: string, status: string) => (await (await as('finance')).put(`/api/deals/${id}/status`).send({ status, reason: 'The client changed their mind' })).status;

let proj = '';
async function unit(code: string) {
  return (await (await as('ops')).post('/api/inventory/properties').send({ projectId: proj, code, propertyType: 'APARTMENT', price: 5_000_000 }).expect(201)).body.id as string;
}
const unitStatus = async (code: string) => (await (await as('ops')).get(`/api/inventory/properties?projectId=${proj}&q=${code}`)).body.items[0].status;

beforeAll(async () => {
  await resetInfra();
  app = await createApp();
  await app.init();
  seed = (await seedDemo(app.get(DB), 'sale-password-123')) as typeof seed;
  const ops = await as('ops');
  const dev = (await ops.post('/api/inventory/developers').send({ name: 'Sale Dev' }).expect(201)).body.id;
  proj = (await ops.post('/api/inventory/projects').send({ developerId: dev, name: 'Sale Project' }).expect(201)).body.id;
});
afterAll(async () => {
  await app?.close();
});

describe('a reservation that becomes a done deal', () => {
  it('is one line in the list, on the done deal, and comes back if that is cancelled', async () => {
    const u = await unit('S-1');
    const lead = await newLead();
    const before = await list('finance');
    const dash = async () => (await (await as('gm')).get('/api/performance/dashboard?scope=COMPANY').expect(200)).body.deals as { reservations: number; doneDeals: number; value: number };
    const d0 = await dash();
    const res = await sell(lead, 'RESERVATION', { propertyId: u, value: 4_900_000 });
    const asOf = (await list('finance')).asOf;
    expect(find(await list('finance'), res)).toBeDefined();
    const done = await sell(lead, 'DONE_DEAL', { propertyId: u, value: 4_800_000 });

    const after = await list('finance');
    expect(find(after, res)).toBeUndefined();
    expect(after.total).toBe(before.total! + 1);
    const line = find(after, done)!;
    expect(line.reservations).toHaveLength(1);
    expect(line.reservations[0]).toMatchObject({ id: res, value: 4_900_000 });
    expect(line.reservations[0].contractPages).toHaveLength(5);
    expect(find(await list('finance', '&status=SENT_TO_FINANCE'), res)).toBeUndefined();
    // A list opened before the sale keeps its rows, so its pages don't shift.
    expect(find(await list('finance', `&asOf=${encodeURIComponent(asOf)}`), res)).toBeDefined();
    const d1 = await dash();
    expect([d1.reservations - d0.reservations, d1.doneDeals - d0.doneDeals, d1.value - d0.value]).toEqual([0, 1, 4_800_000]);
    expect((await (await as('ops')).get(`/api/inventory/properties/${u}/holder`)).body).toMatchObject({ holder: { dealId: done }, otherLiveDeals: 0 });

    expect(await setStatus(done, 'CANCELLED')).toBe(200);
    expect(find(await list('finance'), res)).toBeDefined();
    expect(find(await list('finance'), done)!.reservations).toEqual([]);
    expect(await unitStatus('S-1')).toBe('RESERVED');
    // Cancelled by mistake: it takes its unit back from its own reservation.
    expect(await setStatus(done, 'SENT_TO_FINANCE')).toBe(200);
    expect(await unitStatus('S-1')).toBe('SOLD');
    expect(find(await list('finance'), res)).toBeUndefined();
  });

  it('keeps a reservation of a different unit, which still holds that unit', async () => {
    const [a, b] = [await unit('S-2'), await unit('S-3')];
    const lead = await newLead();
    const res = await sell(lead, 'RESERVATION', { propertyId: a, value: 1_000_000, confirmValue: true });
    const done = await sell(lead, 'DONE_DEAL', { propertyId: b, value: 2_000_000, confirmValue: true });
    const p = await list('finance');
    expect(find(p, res)).toBeDefined();
    expect(find(p, done)!.reservations).toEqual([]);
    expect(await unitStatus('S-2')).toBe('RESERVED');
  });

  it('matches units that were typed rather than picked', async () => {
    const lead = await newLead();
    const res = await sell(lead, 'RESERVATION', { unit: 'Typed 9', value: 1_000_000 });
    const done = await sell(lead, 'DONE_DEAL', { unit: 'typed 9 ', value: 1_000_000 });
    const p = await list('finance');
    expect(find(p, res)).toBeUndefined();
    expect(find(p, done)!.reservations).toHaveLength(1);
  });

  it('a salesman whose reservation a colleague closed still sees it, and Finance sees one sale', async () => {
    const u = await unit('S-4');
    const lead = await newLead('youssef');
    const res = await sell(lead, 'RESERVATION', { propertyId: u, value: 3_000_000, confirmValue: true });
    await (await as('mahmoud')).post(`/api/leads/${lead}/assign`).send({ toUserId: U('mona'), reason: 'On holiday' }).expect(201);
    const done = await sell(lead, 'DONE_DEAL', { propertyId: u, value: 3_000_000, confirmValue: true }, 'mona');
    expect(find(await list('youssef', '&mine=true'), res)).toBeDefined();
    expect(find(await list('youssef', '&mine=true'), done)).toBeUndefined();
    const mona = find(await list('mona', '&mine=true'), done)!;
    expect(mona.reservations).toEqual([]);
    expect(find(await list('finance'), res)).toBeUndefined();
    expect(find(await list('finance'), done)!.reservations).toHaveLength(1);
  });
});

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { DealPlanDetail, NotificationItem } from '@nova/shared';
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
    .send({ phone: `0109${String(1000000 + phoneSeq).slice(-7)}`, clientName: `Plan Client ${phoneSeq}`, campaignId: await campaign('FACEBOOK'), propertyType: 'APARTMENT' });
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


const step = (percent: number, months: number | null, date: string | null = null) => ({ percent, months, date });
const STEPS = [step(500, 0), step(500, 12), step(9000, null, '2030-06-01')];
async function deal(lead: string, action: string, d: object, status = 201, who = 'youssef') {
  const r = await (await as(who)).post(`/api/leads/${lead}/actions`).send({ action, deal: d, contractAttachmentIds: await uploadPages(who) });
  expect(r.status, JSON.stringify(r.body)).toBe(status);
  return r.body.dealId as string;
}
const plan = async (id: string, who = 'ops'): Promise<DealPlanDetail> => (await (await as(who)).get(`/api/deals/${id}/plan`).expect(200)).body;
const alerts = async (who: string, type: string): Promise<NotificationItem[]> => (await (await as(who)).get(`/api/notifications?type=${type}`).expect(200)).body.items;
const todo = async (): Promise<Array<{ dealId: string }>> => (await (await as('ops')).get('/api/deals/plans?todo=true').expect(200)).body.items;

let proj = '';
let other = '';
let planId = '';
let otherPlan = '';
const units: string[] = [];

beforeAll(async () => {
  await resetInfra();
  app = await createApp();
  await app.init();
  seed = (await seedDemo(app.get(DB), 'plans-password-123')) as typeof seed;
  const ops = await as('ops');
  const dev = (await ops.post('/api/inventory/developers').send({ name: 'Plan Dev' }).expect(201)).body.id;
  proj = (await ops.post('/api/inventory/projects').send({ developerId: dev, name: 'Plan Project' }).expect(201)).body.id;
  other = (await ops.post('/api/inventory/projects').send({ developerId: dev, name: 'Other Project' }).expect(201)).body.id;
  for (let n = 1; n <= 5; n++) units.push((await ops.post('/api/inventory/properties').send({ projectId: proj, code: `P-${n}`, propertyType: 'APARTMENT', price: 3_333_333 }).expect(201)).body.id);
});
afterAll(async () => {
  await app?.close();
});

describe('payment plans', () => {
  it('Operations set up several per project; others only look, and see the ones on offer', async () => {
    const ops = await as('ops');
    const url = `/api/inventory/projects/${proj}/plans`;
    await (await as('youssef')).post(url).send({ name: 'Sneaky', steps: STEPS }).expect(403);
    await (await as('finance')).post(url).send({ name: 'Sneaky', steps: STEPS }).expect(403);
    await ops.post(url).send({ name: 'Short', steps: [step(9000, 0)] }).expect(400);
    await ops.post(url).send({ name: 'Both', steps: [step(10_000, 0, '2027-01-01')] }).expect(400);
    await ops.post(url).send({ name: 'No such day', steps: [step(10_000, null, '2027-02-30')] }).expect(400);
    planId = (await ops.post(url).send({ name: '5% + 5%', steps: STEPS }).expect(201)).body.id;
    expect((await ops.post(url).send({ name: '5% + 5% ', steps: STEPS }).expect(409)).body.code).toBe('PLAN_NAME');
    const off = (await ops.post(url).send({ name: 'Cash', steps: [step(10_000, 0)] }).expect(201)).body.id;
    await ops.put(`/api/inventory/plans/${off}`).send({ name: 'Cash', active: false, steps: [step(10_000, 0)] }).expect(200);
    otherPlan = (await ops.post(`/api/inventory/projects/${other}/plans`).send({ name: 'Other', steps: STEPS }).expect(201)).body.id;
    expect((await ops.get(url).expect(200)).body).toHaveLength(2);
    expect((await (await as('youssef')).get(url).expect(200)).body.map((p: { name: string }) => p.name)).toEqual(['5% + 5%']);
  });

  it('a deal takes a copy of the picked plan, with days and amounts from its own contract', async () => {
    const lead = await newLead();
    await routeDown(lead);
    await deal(lead, 'RESERVATION', { propertyId: units[0], value: 3_333_333, plan: { planId: otherPlan } }, 400);
    const reservation = await deal(lead, 'RESERVATION', { propertyId: units[0], value: 3_333_333, plan: { planId, contractDate: '2026-11-30' } });
    // Changing the project's plan later leaves the deal alone.
    await (await as('ops')).put(`/api/inventory/plans/${planId}`).send({ name: '5% + 5%', steps: [step(1000, 0), step(9000, 6)] }).expect(200);
    const p = await plan(reservation, 'youssef');
    expect([p.status, p.canEdit, p.canCheck]).toEqual(['READY', false, false]);
    expect(p.versions[0].installments).toEqual([
      { position: 1, percent: 500, amount: 16_666_665, dueDate: '2026-11-30' },
      { position: 2, percent: 500, amount: 16_666_665, dueDate: '2027-11-30' },
      { position: 3, percent: 9000, amount: 299_999_970, dueDate: '2030-06-01' },
    ]);
    expect((await todo()).some((d) => d.dealId === reservation)).toBe(false);

    // The done deal keeps the reservation's plan and contract date unless another is picked.
    const c = (await (await as('youssef')).get(`/api/inventory/properties/${units[0]}/plans?forLead=${lead}`).expect(200)).body;
    expect(c.reserved).toEqual({ name: '5% + 5%', contractDate: '2026-11-30' });
    const done = await deal(lead, 'DONE_DEAL', { propertyId: units[0], value: 3_000_000 });
    const d = (await plan(done)).versions[0];
    expect([d.contractDate, d.installments[0].amount]).toEqual(['2026-11-30', 15_000_000]);
    // Someone from another team can't open it.
    await (await as('karim')).get(`/api/deals/${done}/plan`).expect(404);
  });

  it('a missing plan never blocks the sale: Operations are told and add it, then the accountant checks it', async () => {
    const lead = await newLead();
    await routeDown(lead);
    const id = await deal(lead, 'DONE_DEAL', { propertyId: units[1], value: 2_000_000, confirmValue: true, plan: { note: 'Contract says 10% down' } });
    expect((await plan(id)).note).toBe('Contract says 10% down');
    expect((await alerts('ops', 'PLAN_NEEDED')).some((n) => n.data['dealId'] === id)).toBe(true);
    expect((await todo())[0].dealId).toBe(id);
    const body = { name: '10% down', contractDate: '2026-12-01', steps: [step(1000, 0), step(9000, 12)], version: 0 };
    await (await as('youssef')).put(`/api/deals/${id}/plan`).send(body).expect(403);
    await (await as('ops')).put(`/api/deals/${id}/plan`).send(body).expect(200);
    // Two people at once: the second one is told.
    expect((await (await as('ops')).put(`/api/deals/${id}/plan`).send(body).expect(409)).body.code).toBe('PLAN_CHANGED');
    expect((await alerts('finance', 'PLAN_READY')).some((n) => n.data['dealId'] === id)).toBe(true);

    // The accountant sends it back with a note, Operations fix it with a reason, and then it is right.
    const check = async (who: string, b: object, status = 201) => (await (await as(who)).post(`/api/deals/${id}/plan/check`).send(b).expect(status)).body;
    await check('ops', { version: 1, ok: true }, 403);
    await check('finance', { version: 1, ok: false }, 400);
    expect((await check('finance', { version: 1, ok: false, note: 'Contract date is 5 December' })).status).toBe('RETURNED');
    expect((await alerts('ops', 'PLAN_RETURNED'))[0].data['reason']).toBe('Contract date is 5 December');
    await (await as('ops')).put(`/api/deals/${id}/plan`).send({ ...body, version: 1, contractDate: '2026-12-05' }).expect(400);
    await (await as('ops')).put(`/api/deals/${id}/plan`).send({ ...body, version: 1, contractDate: '2026-12-05', reason: 'Wrong date' }).expect(200);
    await check('finance', { version: 1, ok: true }, 409);
    const p = await check('finance', { version: 2, ok: true });
    expect([p.status, p.versions.length, p.versions[0].checkedByName !== null, p.versions[1].checkedByName]).toEqual(['CHECKED', 2, true, null]);
    expect((await todo()).some((d) => d.dealId === id)).toBe(false);
  });

  it('older apps that send no plan still save the deal', async () => {
    const lead = await newLead();
    await routeDown(lead);
    const id = await deal(lead, 'RESERVATION', { unit: 'Typed 12', value: 1_000_000 });
    const p = await plan(id);
    expect([p.status, p.projectId, p.versions.length]).toEqual(['MISSING', null, 0]);
    // Once cancelled, it stops waiting and can't take a plan.
    await (await as('finance')).put(`/api/deals/${id}/status`).send({ status: 'CANCELLED', reason: 'The client changed their mind' }).expect(200);
    expect((await todo()).some((d) => d.dealId === id)).toBe(false);
    await (await as('ops')).put(`/api/deals/${id}/plan`).send({ name: 'Late', contractDate: '2026-12-01', steps: STEPS, version: 0 }).expect(409);
    await (await as('youssef')).get('/api/deals/plans').expect(403);
  });
});

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { and, desc, eq } from 'drizzle-orm';
import { resetInfra } from './setup';
import { campaign } from './campaigns';
import { createApp } from '../src/main';
import { seedDemo } from '../src/seed';
import { DB } from '../src/common/tokens';
import type { Db } from '../src/database/db';
import { campaigns, deals, leadEvents, leads, projects, developers } from '../src/database/schema';

let app: INestApplication;
let db: Db;
let seed: Awaited<ReturnType<typeof seedDemo>> & { skipped: false };
const agents: Record<string, ReturnType<typeof request.agent>> = {};
const U = (name: string) => seed.users[`${name}@nova.test`];
let seq = 0;

async function as(name: string) {
  if (!agents[name]) {
    const ag = request.agent(app.getHttpServer());
    await ag.post('/api/auth/login').send({ email: `${name}@nova.test`, password: seed.password }).expect(200);
    agents[name] = ag;
  }
  return agents[name];
}
const phone = () => `0106${String(4_000_000 + ++seq * 37).slice(-7)}`;
async function newLead(extra: Record<string, unknown> = {}) {
  const r = await (await as('ops')).post('/api/leads').send({ phone: phone(), clientName: `Client ${seq}`, campaignId: await campaign('FACEBOOK'), propertyType: 'APARTMENT', ...extra });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body.id as string;
}
const row = async (id: string) => (await db.select().from(leads).where(eq(leads.id, id)))[0];
/** Ops, Omar, Mahmoud, then a salesman of Team 3. */
async function withSalesman(man = 'youssef', extra: Record<string, unknown> = {}) {
  const id = await newLead(extra);
  await (await as('ops')).post(`/api/leads/${id}/assign`).send({ toUserId: U('omar') }).expect(201);
  await (await as('omar')).post(`/api/leads/${id}/assign`).send({ toUserId: U('mahmoud') }).expect(201);
  if (man !== 'mahmoud') await (await as('mahmoud')).post(`/api/leads/${id}/assign`).send({ toUserId: U(man) }).expect(201);
  return id;
}
const act = async (who: string, id: string, body: Record<string, unknown>) => (await as(who)).post(`/api/leads/${id}/actions`).send(body);
const inHours = (h: number) => new Date(Date.now() + h * 3600_000).toISOString();

beforeAll(async () => {
  await resetInfra();
  app = await createApp();
  await app.init();
  db = app.get(DB);
  seed = (await seedDemo(db, 'test-password-123')) as typeof seed;
});
afterAll(async () => {
  await app?.close();
});

describe('campaigns', () => {
  const body = { name: 'Facebook  New Capital', channel: 'FACEBOOK', startsOn: '2026-12-01', budget: 1000 };

  it('only Operations, GM, CEO and admins manage them; everyone else is refused', async () => {
    for (const who of ['director', 'omar', 'mahmoud', 'youssef', 'finance']) {
      await (await as(who)).post('/api/campaigns').send(body).expect(403);
      await (await as(who)).get('/api/campaigns').expect(403);
    }
    const r = await (await as('ops')).post('/api/campaigns').send(body).expect(201);
    expect(r.body).toMatchObject({ name: 'Facebook New Capital', status: 'ACTIVE', leads: 0, budget: 1000 });
    // Unique per company, whatever the case.
    await (await as('gm')).post('/api/campaigns').send({ ...body, name: 'facebook new capital' }).expect(409);
    await (await as('gm')).post('/api/campaigns').send({ ...body, name: 'Backwards', endsOn: '2026-11-01' }).expect(400);
    // Names to pick from: managers too, never salesmen.
    await (await as('mahmoud')).get('/api/campaigns/options').expect(200);
    await (await as('youssef')).get('/api/campaigns/options').expect(403);
  });

  it('a fresh lead needs an active campaign and takes its source; a cold call does not', async () => {
    const ops = await as('ops');
    const base = { phone: phone(), clientName: 'No Campaign' };
    expect((await ops.post('/api/leads').send({ ...base, source: 'FACEBOOK' }).expect(400)).body.code).toBe('CAMPAIGN_REQUIRED');
    await ops.post('/api/leads').send({ ...base, kind: 'COLD', source: 'OTHER' }).expect(201);
    await ops.post('/api/leads').send({ ...base, phone: phone(), kind: 'COLD' }).expect(400);
    // The channel wins over a source that disagrees.
    const id = await newLead({ campaignId: await campaign('EVENT'), source: 'FACEBOOK' });
    expect(await row(id)).toMatchObject({ source: 'EVENT', campaignId: await campaign('EVENT') });

    const c = (await ops.post('/api/campaigns').send({ ...body, name: 'Closing soon', channel: 'WEBSITE' }).expect(201)).body;
    await ops.patch(`/api/campaigns/${c.id}`).send({ status: 'CLOSED' }).expect(200);
    expect((await ops.post('/api/leads').send({ ...base, phone: phone(), campaignId: c.id }).expect(400)).body.code).toBe('CAMPAIGN_CLOSED');
    const names = (await ops.get('/api/campaigns/options?status=ACTIVE').expect(200)).body.map((x: { name: string }) => x.name);
    expect(names).not.toContain('Closing soon');
  });

  it('a campaign of another company is not found', async () => {
    const [other] = await db.insert(campaigns).values({ companyId: seed.otherCompanyId, name: 'Theirs', channel: 'EVENT', startsOn: '2026-01-01' }).returning();
    await (await as('ops')).post('/api/leads').send({ phone: phone(), clientName: 'Other Co', campaignId: other.id }).expect(400);
    await (await as('gm')).patch(`/api/campaigns/${other.id}`).send({ name: 'Mine now' }).expect(404);
    await (await as('gm')).delete(`/api/campaigns/${other.id}`).expect(404);
  });

  it('import matches the name, and a wrong, closed or missing one fails only its row', async () => {
    await campaign('HOTLINE');
    const r = await (await as('ops'))
      .post('/api/leads/bulk')
      .send({
        rows: [
          { phone: phone(), clientName: 'Good One', campaign: 'test  hotline' },
          { phone: phone(), clientName: 'Wrong One', campaign: 'Nope' },
          { phone: phone(), clientName: 'Closed One', campaign: 'Closing soon' },
          { phone: phone(), clientName: 'Missing One', source: 'FACEBOOK' },
          { phone: phone(), clientName: 'Cold One', kind: 'COLD', source: 'OTHER' },
        ],
      })
      .expect(201);
    expect(r.body.map((x: { error?: string }) => x.error ?? 'ok')).toEqual([
      'ok',
      "campaign 'Nope' not found",
      "campaign 'Closing soon' is closed",
      'Pick the campaign this lead came from',
      'ok',
    ]);
    expect((await row(r.body[0].id)).source).toBe('HOTLINE');
  });

  it('managers see the campaign on a lead; a salesman never does, in any response', async () => {
    const id = await withSalesman();
    for (const who of ['ops', 'gm', 'omar', 'mahmoud']) {
      expect((await (await as(who)).get(`/api/leads/${id}`).expect(200)).body.campaign?.name, who).toBe('Test FACEBOOK');
    }
    const list = await (await as('mahmoud')).get(`/api/leads?campaignId=${await campaign('FACEBOOK')}`).expect(200);
    expect(list.body.items.map((l: { id: string }) => l.id)).toContain(id);

    const y = await as('youssef');
    for (const path of [`/api/leads/${id}`, '/api/leads', '/api/leads?view=myLeads', '/api/leads/counts', '/api/notifications']) {
      const text = JSON.stringify((await y.get(path).expect(200)).body);
      expect(text, path).not.toMatch(/campaign/i);
      expect(text, path).not.toContain('Test FACEBOOK');
    }
    await y.get(`/api/leads?campaignId=${await campaign('FACEBOOK')}`).expect(403);
    await y.get('/api/leads?campaignId=NONE').expect(403);
  });

  it('corrects a lead’s campaign and keeps it in the history', async () => {
    const id = await withSalesman();
    await (await as('mahmoud')).post(`/api/leads/${id}/campaign`).send({ campaignId: await campaign('INSTAGRAM') }).expect(403);
    await (await as('gm')).post(`/api/leads/${id}/campaign`).send({ campaignId: await campaign('INSTAGRAM') }).expect(201);
    expect((await row(id)).source).toBe('INSTAGRAM');
    const [e] = await db.select().from(leadEvents).where(and(eq(leadEvents.leadId, id), eq(leadEvents.type, 'CAMPAIGN_CHANGED')));
    expect(e).toMatchObject({ actorUserId: U('gm'), data: { from: 'Test FACEBOOK', to: 'Test INSTAGRAM' } });
    await (await as('gm')).post(`/api/leads/${id}/campaign`).send({ campaignId: null }).expect(400);
  });

  it('with leads it can only be closed; a new channel carries over to its leads; without leads it can go', async () => {
    const ops = await as('ops');
    const c = (await ops.post('/api/campaigns').send({ ...body, name: 'Wrong channel' }).expect(201)).body;
    await ops.post('/api/campaigns').send({ ...body, name: 'Never used' }).expect(201);
    const id = await newLead({ campaignId: c.id });
    expect((await ops.delete(`/api/campaigns/${c.id}`).expect(409)).body.code).toBe('CAMPAIGN_HAS_LEADS');
    const r = await ops.patch(`/api/campaigns/${c.id}`).send({ channel: 'REFERRAL' }).expect(200);
    expect(r.body).toMatchObject({ channel: 'REFERRAL', leads: 1, startsOn: '2026-12-01' });
    expect((await row(id)).source).toBe('REFERRAL');
    const unused = (await ops.get('/api/campaigns?q=never').expect(200)).body.items[0];
    await ops.delete(`/api/campaigns/${unused.id}`).expect(200);
  });
});

describe('campaign charts', () => {
  it('are for the GM, CEO and director only', async () => {
    for (const who of ['ops', 'omar', 'mahmoud', 'youssef', 'finance']) await (await as(who)).get('/api/campaigns/insights').expect(403);
    for (const who of ['gm', 'ceo', 'director']) await (await as(who)).get('/api/campaigns/insights').expect(200);
  });

  it('follows each lead: counts it once per column, ignores cancelled deals, and works out the cost', async () => {
    const gm = await as('gm');
    const [dev] = await db.insert(developers).values({ companyId: seed.companyId, name: 'Chart Dev' }).returning();
    const [project] = await db.insert(projects).values({ companyId: seed.companyId, developerId: dev.id, name: 'Chart Project' }).returning();
    const c = (await gm.post('/api/campaigns').send({ name: 'Chart', channel: 'EVENT', startsOn: '2026-12-01', budget: 3000, projectId: project.id }).expect(201)).body;
    const [won, lost, plain] = [await withSalesman('youssef', { campaignId: c.id }), await withSalesman('youssef', { campaignId: c.id }), await newLead({ campaignId: c.id })];
    void plain;
    await act('youssef', won, { action: 'INTERESTED' });
    await act('youssef', won, { action: 'MEETING', meetingAt: inHours(3), meetingPlace: 'SITE' });
    await act('youssef', lost, { action: 'INTERESTED' });
    await act('youssef', lost, { action: 'NOT_INTERESTED', lostReason: 'LOCATION' });
    const l = await row(won);
    const deal = { companyId: seed.companyId, leadId: won, clientId: l.clientId, salesmanId: U('youssef'), unit: 'A-1', value: 5_000_000 };
    await db.insert(deals).values([
      { ...deal, kind: 'RESERVATION' },
      { ...deal, kind: 'DONE_DEAL' },
      { ...deal, kind: 'DONE_DEAL', value: 9_000_000, financeStatus: 'CANCELLED' },
    ]);
    // An older lead with no campaign keeps its own row, so the totals still add up.
    await db.insert(leads).values({ companyId: seed.companyId, clientId: l.clientId, source: 'EVENT' });

    const r = (await gm.get(`/api/campaigns/insights?projectId=${project.id}`).expect(200)).body;
    expect(r.campaigns).toHaveLength(1);
    expect(r.campaigns[0]).toMatchObject({
      campaign: { name: 'Chart' },
      leads: 3,
      interested: 2,
      meetings: 1,
      reservations: 1,
      doneDeals: 1,
      dealValue: 5_000_000,
      lost: { LOCATION: 1 },
      costPerLead: 1000,
      costPerDeal: 3000,
    });
    expect(r.projects).toEqual([{ id: project.id, name: 'Chart Project' }]);

    const all = (await gm.get('/api/campaigns/insights?channel=EVENT').expect(200)).body;
    expect(all.campaigns.at(-1)).toMatchObject({ campaign: null, leads: 1 });
    expect(all.channels).toHaveLength(1);
    expect(all.channels[0].leads).toBe(all.totals.leads);
    // The same number as the list behind it.
    const list = (await gm.get(`/api/leads?campaignId=${c.id}`).expect(200)).body.items;
    expect(list).toHaveLength(3);
    // Another period has none of them.
    const before = (await gm.get('/api/campaigns/insights?from=2025-01-01&to=2025-01-31').expect(200)).body;
    expect(before).toMatchObject({ campaigns: [], totals: { leads: 0 } });
    await gm.get('/api/campaigns/insights?from=2026-02-01&to=2026-01-01').expect(400);

    const group = (await (await as('ceo')).get('/api/performance/group').expect(200)).body;
    expect(group.find((x: { id: string }) => x.id === seed.companyId).bestCampaign).toEqual({ id: c.id, name: 'Chart', doneDeals: 1 });
  });
});

/**
 * QA suite for the sales module. Each test is named after its case in docs/qa/sales-test-plan.md.
 * Tests assert the business requirement, so a failing test is a bug to report, not a test to change.
 *
 * Fast tests move the clock by editing the deadline and calling the escalation service directly.
 * The "real worker" block at the end runs the BullMQ worker with a 1-minute clock and takes a few minutes.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { eq, sql } from 'drizzle-orm';
import { DEFAULT_RULES, type CompanyRules } from '@nova/shared';
import { resetInfra } from './setup';
import { campaign } from './campaigns';
import { createApp } from '../src/main';
import { seedDemo } from '../src/seed';
import { DB } from '../src/common/tokens';
import type { Db } from '../src/database/db';
import { clients, developers, leads, memberships, projects, properties, users } from '../src/database/schema';
import { EscalationService } from '../src/leads/escalation.service';
import { SettingsService } from '../src/settings/settings.service';
import { ClockService } from '../src/clock/clock.service';
import { jobId } from '../src/clock/clock.queue';
import { ClockWorker } from '../src/worker/clock.worker';

let app: INestApplication;
let db: Db;
let seed: Awaited<ReturnType<typeof seedDemo>> & { skipped: false };
const agents: Record<string, ReturnType<typeof request.agent>> = {};
const U = (email: string) => seed.users[`${email}@nova.test`];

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
function nextPhone() {
  phoneSeq += 1;
  return `0109${String(1000000 + phoneSeq).slice(-7)}`;
}

async function newLead(extra: Record<string, unknown> = {}, by = 'ops') {
  const r = await (await as(by))
    .post('/api/leads')
    .send({ phone: nextPhone(), clientName: 'QA Client', campaignId: await campaign('FACEBOOK'), propertyType: 'APARTMENT', ...extra });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body.id as string;
}

const lead = async (id: string) => (await db.select().from(leads).where(eq(leads.id, id)))[0];

async function assign(by: string, id: string, to: string, reason?: string) {
  return (await as(by)).post(`/api/leads/${id}/assign`).send({ toUserId: U(to), reason });
}

/** Ops -> SM -> TL -> salesman. Defaults to Omar > Mahmoud (Team 3) > Youssef. */
async function routeDown(id: string, salesman = 'youssef', sm = 'omar', tl = 'mahmoud') {
  expect((await assign('ops', id, sm)).status).toBe(201);
  expect((await assign(sm, id, tl)).status).toBe(201);
  expect((await assign(tl, id, salesman)).status).toBe(201);
}

async function setRules(patch: Partial<CompanyRules>) {
  await app.get(SettingsService).updateRules(seed.companyId, U('gm'), { ...DEFAULT_RULES, ...patch });
}

/** Pretend the clock ran out, then run the expiry the way the worker would. */
async function expireNow(id: string) {
  await db.update(leads).set({ clockDeadline: new Date(Date.now() - 1000) }).where(eq(leads.id, id));
  const l = await lead(id);
  return { res: await app.get(EscalationService).expire(id, l.clockSeq), seq: l.clockSeq };
}

async function alertsFor(who: string, id: string, type = 'CLOCK_EXPIRED') {
  const n = await (await as(who)).get('/api/notifications?limit=100').expect(200);
  return n.body.items.filter((x: { type: string; leadId: string }) => x.type === type && x.leadId === id);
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

const inAnHour = () => new Date(Date.now() + 3600_000).toISOString();

beforeAll(async () => {
  await resetInfra();
  app = await createApp();
  await app.init();
  db = app.get(DB);
  seed = (await seedDemo(db, 'qa-password-123')) as typeof seed;
});

afterAll(async () => {
  await app?.close();
});

// ---------------------------------------------------------------------------------------------
describe('1. Intake', () => {
  it('IN-01 Ops adds a lead with every field; it starts in Operations on the clock and is logged', async () => {
    const id = await newLead({ project: 'iCity', developer: 'Mountain View', budgetMin: 4e6, budgetMax: 6e6, rooms: 3, bathrooms: 2 });
    const l = await lead(id);
    expect(l).toMatchObject({ stage: 'OPERATIONS', holderUserId: U('ops'), kind: 'FRESH', status: 'NEW', developer: 'Mountain View', rooms: 3 });
    expect(l.clockDeadline!.getTime() - Date.now()).toBeGreaterThan(14 * 60_000);
    const d = await (await as('gm')).get(`/api/leads/${id}`).expect(200);
    expect(d.body.history[0].type).toBe('CREATED');
  });

  it('IN-02/03 refuses missing fields and a reversed budget', async () => {
    const ops = await as('ops');
    await ops.post('/api/leads').send({ clientName: 'No Phone', campaignId: await campaign('FACEBOOK') }).expect(400);
    await ops.post('/api/leads').send({ phone: nextPhone(), campaignId: await campaign('FACEBOOK') }).expect(400);
    await ops.post('/api/leads').send({ phone: nextPhone(), clientName: 'No Source' }).expect(400);
    await ops.post('/api/leads').send({ phone: nextPhone(), clientName: 'Budget', campaignId: await campaign('OTHER'), budgetMin: 9, budgetMax: 1 }).expect(400);
  });

  it('IN-04/05 one client per phone in any format; a second request is a new lead on the same client', async () => {
    const ops = await as('ops');
    const a = await ops.post('/api/leads').send({ phone: '01001234567', clientName: 'Hala Fathy', campaignId: await campaign('FACEBOOK'), propertyType: 'APARTMENT' }).expect(201);
    for (const p of ['+20 100 123 4567', '00201001234567', '٠١٠٠١٢٣٤٥٦٧']) {
      const c = await ops.get(`/api/leads/check-phone?phone=${encodeURIComponent(p)}`).expect(200);
      expect(c.body.client?.name, p).toBe('Hala Fathy');
    }
    const b = await ops.post('/api/leads').send({ phone: '+201001234567', clientName: 'Hala', campaignId: await campaign('HOTLINE'), propertyType: 'VILLA' }).expect(201);
    expect(b.body.existingClient).toBe(true);
    expect(b.body.id).not.toBe(a.body.id);
    const rows = await db.select().from(clients).where(eq(clients.phone, '201001234567'));
    expect(rows).toHaveLength(1);
  });

  it('IN-07 refuses "send to the same salesman" when that salesman does not handle the client', async () => {
    const ops = await as('ops');
    const phone = nextPhone();
    await ops.post('/api/leads').send({ phone, clientName: 'Repeat', campaignId: await campaign('FACEBOOK') }).expect(201);
    await ops.post('/api/leads').send({ phone, clientName: 'Repeat', campaignId: await campaign('FACEBOOK'), sendToSalesmanId: U('karim') }).expect(400);
  });

  it('IN-08 a salesman cannot look up any phone number and see the client and who handles them', async () => {
    const r = await (await as('karim')).get('/api/leads/check-phone?phone=01001234567');
    expect(r.status, `salesman got ${r.status}: ${JSON.stringify(r.body).slice(0, 200)}`).toBe(403);
  });

  it('IN-08b Finance cannot look up clients by phone', async () => {
    const r = await (await as('finance')).get('/api/leads/check-phone?phone=01001234567');
    expect(r.status, JSON.stringify(r.body).slice(0, 200)).toBe(403);
  });

  it('IN-09 salesman and Finance cannot add leads', async () => {
    for (const who of ['youssef', 'finance']) {
      await (await as(who)).post('/api/leads').send({ phone: nextPhone(), clientName: 'X Y', campaignId: await campaign('OTHER') }).expect(403);
    }
  });

  it('IN-09b only Operations adds or imports leads; managers and the CEO get 403', async () => {
    for (const who of ['ceo', 'gm', 'director', 'omar', 'hady']) {
      await (await as(who)).post('/api/leads').send({ phone: nextPhone(), clientName: 'X Y', campaignId: await campaign('OTHER') }).expect(403);
      await (await as(who)).post('/api/leads/bulk').send({ rows: [{ phone: nextPhone(), clientName: 'X Y', campaignId: await campaign('OTHER') }] }).expect(403);
    }
    // Managers can still look a client up by phone.
    await (await as('gm')).get('/api/leads/check-phone?phone=01001234567').expect(200);
  });

  it('IN-09c a phone whose leading 0 Excel dropped is shown and dialled with the 0 back', async () => {
    const r = await (await as('ops')).post('/api/leads/bulk').send({ rows: [{ phone: '1022223399', clientName: 'Zero Back', campaignId: await campaign('OTHER') }] }).expect(201);
    expect(r.body[0].error ?? null).toBeNull();
    const [c] = await db.select().from(clients).where(eq(clients.name, 'Zero Back'));
    expect(c).toMatchObject({ phone: '201022223399', phoneDisplay: '01022223399' });
  });

  it('IN-10 bulk add keeps the good rows and reports the bad one', async () => {
    const r = await (await as('ops'))
      .post('/api/leads/bulk')
      .send({ rows: [
        { phone: nextPhone(), clientName: 'Bulk One', campaignId: await campaign('EVENT') },
        { phone: '0101', clientName: 'Bulk Short', campaignId: await campaign('EVENT') }, // too short: should be reported for row 2 only
        { phone: nextPhone(), clientName: 'Bulk Three', campaignId: await campaign('EVENT') },
      ] })
      .expect(201);
    expect(r.body.map((x: { error?: string }) => !!x.error)).toEqual([false, true, false]);
  });

  it('IN-11 a cold call has no clock', async () => {
    const id = await newLead({ kind: 'COLD' });
    expect((await lead(id)).clockDeadline).toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------
describe('2. Lifecycle and routing', () => {
  it('LC-01/02 passes every level, fills the chain and restarts the clock at each hand-off', async () => {
    const id = await newLead();
    const seqs: number[] = [(await lead(id)).clockSeq];
    const q = app.get(ClockService).queue;
    for (const [by, to, stage] of [['ops', 'omar', 'SALES_MANAGER'], ['omar', 'mahmoud', 'TEAM_LEADER'], ['mahmoud', 'youssef', 'SALESMAN']] as const) {
      await new Promise((r) => setTimeout(r, 20));
      expect((await assign(by, id, to)).status).toBe(201);
      const l = await lead(id);
      expect(l.stage).toBe(stage);
      expect(l.holderUserId).toBe(U(to));
      expect(l.clockSeq).toBe(seqs.at(-1)! + 1);
      expect(await q.getJob(jobId.expire(id, seqs.at(-1)!))).toBeFalsy(); // old job removed
      expect(await q.getJob(jobId.expire(id, l.clockSeq))).toBeTruthy(); // new job armed
      seqs.push(l.clockSeq);
    }
    const l = await lead(id);
    expect(l).toMatchObject({ salesManagerId: U('omar'), teamLeaderId: U('mahmoud'), salesmanId: U('youssef'), teamId: seed.units.team3 });
    const h = await (await as('gm')).get(`/api/leads/${id}`).expect(200);
    expect(h.body.history.map((e: { type: string }) => e.type)).toEqual(['CREATED', 'ASSIGNED', 'ASSIGNED', 'ASSIGNED']);
  });

  it('LC-03 Operations can only send to a sales manager', async () => {
    const id = await newLead();
    expect((await assign('ops', id, 'mahmoud')).status).toBe(403);
    expect((await assign('ops', id, 'youssef')).status).toBe(403);
  });

  it('LC-03b the GM sends a lead waiting with Operations to a sales manager without a reason; others still need one', async () => {
    const id = await newLead();
    const r = await (await as('gm')).post(`/api/leads/${id}/assign`).send({ toUserId: U('omar') });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(await lead(id)).toMatchObject({ holderUserId: U('omar'), stage: 'SALES_MANAGER' });
    // Once it has left the queue, a move by someone who doesn't hold it still needs a reason.
    const again = await (await as('gm')).post(`/api/leads/${id}/assign`).send({ toUserId: U('mahmoud') });
    expect(again.status).toBe(400);
  });

  it('LC-04 a sales manager cannot skip the team leader and hand a lead straight to a salesman', async () => {
    const id = await newLead();
    await assign('ops', id, 'omar');
    const r = await assign('omar', id, 'youssef');
    expect(r.status, 'SM -> salesman directly was accepted; the lead skipped the team leader').toBe(403);
  });

  it('LC-05 managers cannot route outside their part of the chart', async () => {
    const id = await newLead();
    await assign('ops', id, 'omar');
    expect((await assign('omar', id, 'tarek')).status).toBe(403); // Nadia's team
    await assign('omar', id, 'mahmoud');
    expect((await assign('mahmoud', id, 'karim')).status).toBe(403); // Team 1
  });

  it('LC-06/07 GM moves a lead from an idle salesman with a reason; old salesman is told and loses access', async () => {
    const id = await newLead();
    await routeDown(id);
    expect((await assign('gm', id, 'karim')).status).toBe(400); // reason needed
    expect((await assign('gm', id, 'karim', 'Youssef is on leave')).status).toBe(201);
    const l = await lead(id);
    expect(l).toMatchObject({ holderUserId: U('karim'), teamId: seed.units.team1, teamLeaderId: U('hady') });
    expect((await alertsFor('youssef', id, 'LEAD_MOVED')).length).toBe(1);
    expect((await alertsFor('karim', id, 'LEAD_ASSIGNED')).length).toBe(1);
    await (await as('youssef')).get(`/api/leads/${id}`).expect(404);
    const h = await (await as('gm')).get(`/api/leads/${id}`).expect(200);
    expect(h.body.history.at(-1)).toMatchObject({ type: 'MOVED', data: { reason: 'Youssef is on leave' } });
  });

  it('LC-08 a lead cannot be handed to someone whose login is turned off', async () => {
    const gm = await as('gm');
    await gm.post(`/api/org/users/${U('rania')}/active`).send({ active: false }).expect(201);
    try {
      const id = await newLead();
      await assign('ops', id, 'omar');
      await assign('omar', id, 'mahmoud');
      const r = await assign('mahmoud', id, 'rania');
      expect(r.status, 'handed to a turned-off login').toBe(400);
    } finally {
      await gm.post(`/api/org/users/${U('rania')}/active`).send({ active: true });
    }
  });

  it('LC-09 a lead cannot go to a person in another company', async () => {
    const id = await newLead();
    const r = await (await as('gm')).post(`/api/leads/${id}/assign`).send({ toUserId: U('ceo'), reason: 'x' });
    expect(r.status).toBe(400);
  });

  it('LC-10/11 recycle Not interested to another salesman (TL), refuse other statuses and salesmen', async () => {
    const id = await newLead();
    await routeDown(id);
    await (await as('youssef')).post(`/api/leads/${id}/actions`).send({ action: 'INTERESTED' }).expect(201);
    await (await as('mahmoud')).post(`/api/leads/${id}/recycle`).send({ toUserId: U('mona') }).expect(400);
    await (await as('youssef')).post(`/api/leads/${id}/actions`).send({ action: 'NOT_INTERESTED', lostReason: 'PRICE' }).expect(201);
    await (await as('youssef')).post(`/api/leads/${id}/recycle`).send({ toUserId: U('mona') }).expect(403);
    await (await as('mahmoud')).post(`/api/leads/${id}/recycle`).send({ toUserId: U('mona') }).expect(201);
    expect(await lead(id)).toMatchObject({ holderUserId: U('mona'), status: 'NEW' });
  });

  it('LC-12 a Not interested or Not reachable lead cannot be moved with a fresh clock; it is recycled instead', async () => {
    for (const action of ['NOT_INTERESTED', 'NOT_REACHABLE'] as const) {
      const id = await newLead();
      await routeDown(id);
      await (await as('youssef')).post(`/api/leads/${id}/actions`).send({ action, lostReason: action === 'NOT_INTERESTED' ? 'PRICE' : undefined }).expect(201);
      const before = await lead(id);
      const r = await (await as('gm')).post(`/api/leads/${id}/assign`).send({ toUserId: U('mona'), reason: 'try again' });
      expect(r.status, action).toBe(409);
      expect(r.body.code).toBe('USE_RECYCLE');
      expect(await lead(id)).toMatchObject({ holderUserId: before.holderUserId, clockDeadline: before.clockDeadline, status: action });
    }
  });

  it('LC-13 a notification shows the lead status only while the reader can still see the lead', async () => {
    const id = await newLead();
    await routeDown(id);
    await (await as('youssef')).post(`/api/leads/${id}/actions`).send({ action: 'NOT_INTERESTED', lostReason: 'PRICE' }).expect(201);
    const statusFor = async (who: string) => {
      const r = await (await as(who)).get('/api/notifications?limit=100').expect(200);
      const mine = (r.body.items as Array<{ leadId: string; leadStatus?: string | null }>).filter((n) => n.leadId === id);
      expect(mine.length, who).toBeGreaterThan(0);
      return [...new Set(mine.map((n) => n.leadStatus ?? null))];
    };
    expect(await statusFor('youssef')).toEqual(['NOT_INTERESTED']);
    await (await as('mahmoud')).post(`/api/leads/${id}/recycle`).send({ toUserId: U('mona') }).expect(201);
    // Youssef no longer holds it, so his old alert keeps its words but not the live status.
    expect(await statusFor('youssef')).toEqual([null]);
    expect(await statusFor('mahmoud')).toEqual(['NEW']);
  });

  it('LC-12b someone who cannot move the lead at all gets 403, not USE_RECYCLE', async () => {
    const id = await newLead();
    await routeDown(id);
    await (await as('youssef')).post(`/api/leads/${id}/actions`).send({ action: 'NOT_INTERESTED', lostReason: 'PRICE' }).expect(201);
    const r = await (await as('youssef')).post(`/api/leads/${id}/assign`).send({ toUserId: U('mona'), reason: 'x' });
    expect(r.status).toBe(403);
  });
});

// ---------------------------------------------------------------------------------------------
describe('3. Salesman actions', () => {
  it('AC-01..05 records each non-deal action, logs it and counts it', async () => {
    for (const action of ['CALL_BACK', 'INTERESTED', 'MEETING', 'NOT_INTERESTED', 'NOT_REACHABLE']) {
      const id = await newLead();
      await routeDown(id, 'ahmed.samir');
      const r = await (await as('ahmed.samir'))
        .post(`/api/leads/${id}/actions`)
        .send({
          action,
          callbackAt: action === 'CALL_BACK' ? inAnHour() : undefined,
          ...(action === 'MEETING' ? { meetingAt: inAnHour(), meetingPlace: 'SITE' } : {}),
          ...(action === 'NOT_INTERESTED' ? { lostReason: 'PRICE' } : {}),
        });
      expect(r.status, `${action}: ${JSON.stringify(r.body)}`).toBe(201);
      const l = await lead(id);
      expect(l.status).toBe(action);
      expect(l.clockDeadline).toBeNull();
    }
    const me = await (await as('ahmed.samir')).get('/api/performance/me').expect(200);
    expect(me.body.today).toMatchObject({ callBack: 1, interested: 1, meeting: 1, notInterested: 1, notReachable: 1 });
  });

  it('AC-08/09 a callback needs a future date and time', async () => {
    const id = await newLead();
    await routeDown(id);
    const y = await as('youssef');
    await y.post(`/api/leads/${id}/actions`).send({ action: 'CALL_BACK' }).expect(400);
    await y.post(`/api/leads/${id}/actions`).send({ action: 'CALL_BACK', callbackAt: new Date(Date.now() - 3600_000).toISOString() }).expect(400);
  });

  it('AC-10 the callback reminder reaches the salesman at the chosen time', async () => {
    const id = await newLead();
    await routeDown(id);
    await (await as('youssef')).post(`/api/leads/${id}/actions`).send({ action: 'CALL_BACK', callbackAt: inAnHour() }).expect(201);
    const jobs = await app.get(ClockService).queue.getJobs(['delayed']);
    const job = jobs.find((j) => j.name === 'callback-due' && j.data.leadId === id);
    expect(job).toBeTruthy();
    expect(Math.abs(job!.opts.delay! - 3600_000)).toBeLessThan(5000);
    expect(await app.get(EscalationService).callbackDue(id, job!.data.actionId)).toBe('sent');
    expect((await alertsFor('youssef', id, 'CALLBACK_DUE')).length).toBe(1);
  });

  it('AC-11/12/13 a deal needs exactly 5 of the salesman’s own unused pages, then goes to Finance', async () => {
    const id = await newLead();
    await routeDown(id);
    const y = await as('youssef');
    const deal = { unit: 'B2-1104', value: 5_200_000 };
    const four = await uploadPages('youssef', 4);
    await y.post(`/api/leads/${id}/actions`).send({ action: 'RESERVATION', deal, contractAttachmentIds: four }).expect(400);
    const monaPages = await uploadPages('mona', 5);
    await y.post(`/api/leads/${id}/actions`).send({ action: 'RESERVATION', deal, contractAttachmentIds: monaPages }).expect(400);
    const five = await uploadPages('youssef', 5);
    await y.post(`/api/leads/${id}/actions`).send({ action: 'RESERVATION', contractAttachmentIds: five }).expect(400); // no unit/value
    const r = await y.post(`/api/leads/${id}/actions`).send({ action: 'RESERVATION', deal, contractAttachmentIds: five }).expect(201);
    expect(r.body.dealId).toBeTruthy();
    // Same pages can't be reused on another deal.
    const id2 = await newLead();
    await routeDown(id2);
    await y.post(`/api/leads/${id2}/actions`).send({ action: 'DONE_DEAL', deal, contractAttachmentIds: five }).expect(400);

    for (const who of ['finance', 'mahmoud', 'omar']) expect((await alertsFor(who, id, 'DEAL_CREATED')).length, who).toBe(1);
    const fin = await (await as('finance')).get('/api/deals').expect(200);
    const d = fin.body.items.find((x: { id: string }) => x.id === r.body.dealId);
    expect(d).toMatchObject({ financeStatus: 'SENT_TO_FINANCE', kind: 'RESERVATION' });
    expect(d.contractPages).toHaveLength(5);
    await (await as('finance')).get(`/api/attachments/${five[0]}/url`).expect(200);
    await (await as('karim')).get(`/api/attachments/${five[0]}/url`).expect(403);
  });

  it('AC-15 a deal takes its unit from Inventory: reserved, then sold, and freed if Finance cancels', async () => {
    const ops = await as('ops');
    const dev = (await ops.post('/api/inventory/developers').send({ name: 'Deal Dev' }).expect(201)).body.id;
    const proj = (await ops.post('/api/inventory/projects').send({ developerId: dev, name: 'Deal Project' }).expect(201)).body.id;
    const unit = (await ops.post('/api/inventory/properties').send({ projectId: proj, code: 'D-1', propertyType: 'APARTMENT', price: 4_000_000 }).expect(201)).body.id;
    const status = async () => (await ops.get(`/api/inventory/properties?projectId=${proj}`)).body.items[0].status;
    const y = await as('youssef');
    const [a, b] = [await newLead(), await newLead()];
    await routeDown(a);
    await routeDown(b);
    // The unit list a salesman picks from.
    expect((await y.get(`/api/inventory/properties?forLead=${a}&projectId=${proj}`).expect(200)).body.items).toHaveLength(1);

    const res = await y
      .post(`/api/leads/${a}/actions`)
      .send({ action: 'RESERVATION', deal: { propertyId: unit, value: 4_000_000 }, contractAttachmentIds: await uploadPages('youssef') })
      .expect(201);
    expect(await status()).toBe('RESERVED');
    const fin = await as('finance');
    const deal = (await fin.get('/api/deals').expect(200)).body.items.find((x: { id: string }) => x.id === res.body.dealId);
    expect(deal).toMatchObject({ unit: 'D-1', project: 'Deal Project', developer: 'Deal Dev' });

    // Another client can't take it, and it's gone from their list.
    expect((await y.get(`/api/inventory/properties?forLead=${b}&projectId=${proj}`)).body.items).toHaveLength(0);
    const taken = await y
      .post(`/api/leads/${b}/actions`)
      .send({ action: 'RESERVATION', deal: { propertyId: unit, value: 4_000_000 }, contractAttachmentIds: await uploadPages('youssef') });
    expect(taken.status, JSON.stringify(taken.body)).toBe(409);

    // The same client closes on it: sold.
    const done = await y
      .post(`/api/leads/${a}/actions`)
      .send({ action: 'DONE_DEAL', deal: { propertyId: unit, value: 3_900_000 }, contractAttachmentIds: await uploadPages('youssef') })
      .expect(201);
    expect(await status()).toBe('SOLD');
    await ops.delete(`/api/inventory/properties/${unit}`).expect(409);

    // Finance cancels the done deal: back to reserved; cancels the reservation: available again.
    await fin.put(`/api/deals/${done.body.dealId}/status`).send({ status: 'CANCELLED', reason: 'The client changed their mind' }).expect(200);
    expect(await status()).toBe('RESERVED');
    await fin.put(`/api/deals/${res.body.dealId}/status`).send({ status: 'CANCELLED', reason: 'The client changed their mind' }).expect(200);
    expect(await status()).toBe('AVAILABLE');
  });

  it('AC-16 a unit from another company cannot be used for a deal', async () => {
    const [other] = await db.insert(developers).values({ companyId: seed.otherCompanyId, name: 'Elsewhere Dev' }).returning();
    const [op] = await db.insert(projects).values({ companyId: seed.otherCompanyId, developerId: other.id, name: 'Elsewhere' }).returning();
    const [ou] = await db
      .insert(properties)
      .values({ companyId: seed.otherCompanyId, projectId: op.id, code: 'X-1', propertyType: 'VILLA', price: 9_000_000 })
      .returning();
    const id = await newLead();
    await routeDown(id);
    await (await as('youssef'))
      .post(`/api/leads/${id}/actions`)
      .send({ action: 'RESERVATION', deal: { propertyId: ou.id, value: 1 }, contractAttachmentIds: await uploadPages('youssef') })
      .expect(400);
  });

  it('AC-14 only the salesman holding the lead can record an action', async () => {
    const id = await newLead();
    await routeDown(id);
    for (const who of ['mona', 'mahmoud', 'omar']) {
      const r = await (await as(who)).post(`/api/leads/${id}/actions`).send({ action: 'INTERESTED' });
      expect(r.status, who).toBe(403);
    }
  });

  it('AC-15 the first action stops the clock; a later action does not restart it', async () => {
    const id = await newLead();
    await routeDown(id);
    const seq = (await lead(id)).clockSeq;
    await (await as('youssef')).post(`/api/leads/${id}/actions`).send({ action: 'INTERESTED' }).expect(201);
    expect(await app.get(ClockService).queue.getJob(jobId.expire(id, seq))).toBeFalsy();
    expect(await app.get(EscalationService).expire(id, seq)).toBe('stale');
    await (await as('youssef')).post(`/api/leads/${id}/actions`).send({ action: 'MEETING', meetingAt: new Date(Date.now() + 86_400_000).toISOString(), meetingPlace: 'OFFICE' }).expect(201);
    expect((await lead(id)).clockDeadline).toBeNull();
  });

  it('AC-16 repeating "Interested" on the same lead must not count as several interested clients', async () => {
    const id = await newLead();
    await routeDown(id, 'rania');
    const before = (await (await as('rania')).get('/api/performance/me').expect(200)).body.today.interested;
    for (let i = 0; i < 10; i++) await (await as('rania')).post(`/api/leads/${id}/actions`).send({ action: 'INTERESTED' }).expect(201);
    const after = (await (await as('rania')).get('/api/performance/me').expect(200)).body.today.interested;
    expect(after - before, 'one lead marked Interested 10 times counted as 10 toward the daily target').toBe(1);
  });
});

// ---------------------------------------------------------------------------------------------
describe('4. No-action timer and alerts', () => {
  it('TM-01 the clock length follows the rules', async () => {
    await setRules({ clockMinutes: 3 });
    try {
      const id = await newLead();
      const l = await lead(id);
      const job = await app.get(ClockService).queue.getJob(jobId.expire(id, l.clockSeq));
      expect(Math.abs(job!.opts.delay! - 3 * 60_000)).toBeLessThan(3000);
    } finally {
      await setRules({});
    }
  });

  it('TM-03 an early expiry job does nothing', async () => {
    const id = await newLead();
    const l = await lead(id);
    expect(await app.get(EscalationService).expire(id, l.clockSeq)).toBe('stale');
  });

  it('TM-04/08 salesman stage: holder, TL, SM, director and GM alerted with the lead details; nobody else', async () => {
    const id = await newLead({}, 'ops');
    await db.update(clients).set({ name: 'Timer Salesman' }).where(eq(clients.id, (await lead(id)).clientId));
    await routeDown(id, 'mona');
    expect((await expireNow(id)).res).toBe('expired');
    for (const who of ['mona', 'mahmoud', 'omar', 'director', 'gm']) {
      const a = await alertsFor(who, id);
      expect(a.length, who).toBe(1);
      expect(a[0].title).toContain('Timer Salesman');
      expect(a[0].body).toContain('Mona Ashraf');
      expect(a[0].body).toContain('Team 3');
      expect(a[0].body).toContain('Omar Hassan');
    }
    for (const who of ['karim', 'hady', 'nadia', 'tarek', 'youssef', 'ops', 'finance']) {
      expect((await alertsFor(who, id)).length, who).toBe(0);
    }
  });

  it('TM-05 team leader stage: TL, SM, director, GM alerted', async () => {
    const id = await newLead();
    await assign('ops', id, 'omar');
    await assign('omar', id, 'mahmoud');
    expect((await expireNow(id)).res).toBe('expired');
    for (const who of ['mahmoud', 'omar', 'director', 'gm']) expect((await alertsFor(who, id)).length, who).toBe(1);
  });

  it('TM-06 sales manager stage: SM, director, GM alerted', async () => {
    const id = await newLead();
    await assign('ops', id, 'nadia');
    expect((await expireNow(id)).res).toBe('expired');
    for (const who of ['nadia', 'director', 'gm']) expect((await alertsFor(who, id)).length, who).toBe(1);
    expect((await alertsFor('omar', id)).length).toBe(0);
  });

  it('TM-07 operations stage: Ops and GM alerted', async () => {
    const id = await newLead();
    expect((await expireNow(id)).res).toBe('expired');
    for (const who of ['ops', 'gm']) expect((await alertsFor(who, id)).length, who).toBe(1);
  });

  it('TM-09 alert roles follow the rules (CEO added, director removed)', async () => {
    await setRules({ alertRoles: ['TEAM_LEADER', 'SALES_MANAGER', 'GM', 'CEO'] });
    try {
      const id = await newLead();
      await routeDown(id);
      await expireNow(id);
      expect((await alertsFor('director', id)).length).toBe(0);
      expect((await alertsFor('ceo', id)).length).toBe(1);
    } finally {
      await setRules({});
    }
  });

  it('TM-10 a duplicate or stale job alerts only once', async () => {
    const id = await newLead();
    await routeDown(id);
    const { seq } = await expireNow(id);
    const esc = app.get(EscalationService);
    expect(await esc.expire(id, seq)).toBe('stale');
    expect(await esc.expire(id, seq - 1)).toBe('stale');
    expect((await alertsFor('gm', id)).length).toBe(1);
  });

  it('TM-11 a restarted worker re-arms running clocks', async () => {
    const id = await newLead();
    const l = await lead(id);
    await app.get(ClockService).cancelExpiry(id, l.clockSeq);
    await app.get(EscalationService).recover();
    expect(await app.get(ClockService).queue.getJob(jobId.expire(id, l.clockSeq))).toBeTruthy();
  });
});

// ---------------------------------------------------------------------------------------------
describe('5. Auto-switch', () => {
  const allOn = { sameTeam: { enabled: true, afterMinutes: 0 }, sameUnit: { enabled: true, afterMinutes: 0 }, otherUnit: { enabled: true, afterMinutes: 0 } };

  it('AS-01 off by default: no switch is planned', async () => {
    await setRules({});
    const id = await newLead();
    await routeDown(id);
    const { seq } = await expireNow(id);
    expect(await app.get(ClockService).queue.getJob(jobId.autoSwitch(id, seq, 1))).toBeFalsy();
  });

  it('AS-02/03/04/09 team > other team > other sales manager, each step logged as automatic and announced', async () => {
    await setRules({ autoSwitch: allOn });
    try {
      const esc = app.get(EscalationService);
      const id = await newLead();
      await routeDown(id, 'youssef');
      // Level 1: another salesman in Team 3.
      let { seq } = await expireNow(id);
      expect(await esc.autoSwitch(id, seq, 1)).toBe('switched');
      let l = await lead(id);
      expect(l.teamId).toBe(seed.units.team3);
      expect(l.stage).toBe('SALESMAN');
      expect(['ahmed.samir', 'mona', 'rania'].map(U)).toContain(l.holderUserId);
      expect((await alertsFor('youssef', id, 'LEAD_MOVED')).length).toBe(1);
      expect((await alertsFor('mahmoud', id, 'AUTO_SWITCHED')).length).toBe(1);
      // Level 2: Team 1 (Hady), same unit.
      ({ seq } = await expireNow(id));
      expect(await esc.autoSwitch(id, seq, 2)).toBe('switched');
      l = await lead(id);
      expect(l).toMatchObject({ stage: 'TEAM_LEADER', holderUserId: U('hady'), teamId: seed.units.team1 });
      // Level 3: another sales manager (Nadia).
      ({ seq } = await expireNow(id));
      expect(await esc.autoSwitch(id, seq, 3)).toBe('switched');
      l = await lead(id);
      expect(l).toMatchObject({ stage: 'SALES_MANAGER', holderUserId: U('nadia'), salesUnitId: seed.units.nadiaUnit });
      const h = await (await as('gm')).get(`/api/leads/${id}`).expect(200);
      const auto = h.body.history.filter((e: { type: string }) => e.type === 'AUTO_SWITCHED');
      expect(auto.map((e: { data: { level: number } }) => e.data.level)).toEqual([1, 2, 3]);
      expect(auto.every((e: { actor: unknown }) => e.actor === null)).toBe(true);
    } finally {
      await setRules({});
    }
  });

  /** Run whatever auto-switch the worker planned for this lead, without assuming its level numbering. */
  async function runPlannedSwitch(id: string) {
    const jobs = await app.get(ClockService).queue.getJobs(['delayed', 'waiting']);
    const job = jobs.find((j) => j.name === 'auto-switch' && j.data.leadId === id);
    if (!job) return 'none planned';
    await job.remove();
    return app.get(EscalationService).autoSwitch(job.data.leadId, job.data.seq, job.data.level);
  }

  it('AS-10 the number of teammates tried before moving to another team is configurable (rules.autoSwitch.sameTeam.maxSalesmen)', async () => {
    await setRules({
      autoSwitch: {
        ...DEFAULT_RULES.autoSwitch,
        sameTeam: { enabled: true, afterMinutes: 0, maxSalesmen: 2 },
        sameUnit: { enabled: true, afterMinutes: 0 },
      } as CompanyRules['autoSwitch'],
    });
    try {
      const id = await newLead();
      await routeDown(id, 'youssef');
      const team3 = ['ahmed.samir', 'mona', 'rania'].map(U);
      await expireNow(id);
      expect(await runPlannedSwitch(id)).toBe('switched');
      const first = (await lead(id)).holderUserId;
      expect(team3, 'first switch stays in Team 3').toContain(first);
      await expireNow(id);
      expect(await runPlannedSwitch(id), 'second teammate should be tried').toBe('switched');
      const second = await lead(id);
      expect(second.stage, 'with maxSalesmen = 2 the lead should still be with a Team 3 salesman').toBe('SALESMAN');
      expect(team3).toContain(second.holderUserId);
      expect(second.holderUserId).not.toBe(first);
      await expireNow(id);
      expect(await runPlannedSwitch(id)).toBe('switched');
      expect(await lead(id), 'after 2 teammates it moves to another team').toMatchObject({ stage: 'TEAM_LEADER', holderUserId: U('hady') });
    } finally {
      await setRules({});
    }
  });

  it('AS-11 the teammate is picked at random, not always the least loaded', async () => {
    await setRules({ autoSwitch: { ...DEFAULT_RULES.autoSwitch, sameTeam: { enabled: true, afterMinutes: 0 } } });
    try {
      // Load Ahmed Samir and Mona with open fresh leads so "least loaded" would always pick Rania.
      for (let i = 0; i < 15; i++) {
        for (const who of ['ahmed.samir', 'mona']) {
          const x = await newLead();
          await routeDown(x, who);
        }
      }
      const picks: string[] = [];
      for (let i = 0; i < 10; i++) {
        const id = await newLead();
        await routeDown(id, 'youssef');
        await expireNow(id);
        expect(await runPlannedSwitch(id)).toBe('switched');
        picks.push((await lead(id)).holderUserId!);
        // Take the lead back off the clock so it does not change the load.
        await (await as(Object.keys(seed.users).find((e) => seed.users[e] === picks.at(-1))!.split('@')[0]))
          .post(`/api/leads/${id}/actions`)
          .send({ action: 'NOT_REACHABLE' });
      }
      const others = picks.filter((u) => u !== U('rania')).length;
      expect(others, `10 switches all went to the least-loaded salesman: picks are not random`).toBeGreaterThan(0);
    } finally {
      await setRules({});
    }
  });

  it('AS-06 never switches to someone already tried or turned off', async () => {
    await setRules({ autoSwitch: { ...DEFAULT_RULES.autoSwitch, sameTeam: { enabled: true, afterMinutes: 0 } } });
    const gm = await as('gm');
    try {
      await gm.post(`/api/org/users/${U('dina')}/active`).send({ active: false }).expect(201);
      const id = await newLead();
      await routeDown(id, 'karim', 'omar', 'hady'); // Team 1: Karim, Dina (off)
      const { seq } = await expireNow(id);
      expect(await app.get(EscalationService).autoSwitch(id, seq, 1)).toBe('nobody');
      expect((await lead(id)).holderUserId).toBe(U('karim'));
    } finally {
      await gm.post(`/api/org/users/${U('dina')}/active`).send({ active: true });
      await setRules({});
    }
  });

  it('AS-07 an action between expiry and switch cancels the switch', async () => {
    await setRules({ autoSwitch: allOn });
    try {
      const id = await newLead();
      await routeDown(id);
      const { seq } = await expireNow(id);
      await (await as('youssef')).post(`/api/leads/${id}/actions`).send({ action: 'NOT_REACHABLE' }).expect(201);
      expect(await app.get(EscalationService).autoSwitch(id, seq, 1)).toBe('stale');
      expect((await lead(id)).holderUserId).toBe(U('youssef'));
    } finally {
      await setRules({});
    }
  });

  it('AS-08 when no one is left at any level, managers are told the lead is stuck', async () => {
    await setRules({ autoSwitch: { ...DEFAULT_RULES.autoSwitch, sameTeam: { enabled: true, afterMinutes: 0 } } });
    const gm = await as('gm');
    try {
      await gm.post(`/api/org/users/${U('dina')}/active`).send({ active: false }).expect(201);
      const id = await newLead();
      await routeDown(id, 'karim', 'omar', 'hady');
      const { seq } = await expireNow(id);
      expect(await app.get(EscalationService).autoSwitch(id, seq, 1)).toBe('nobody');
      const h = await gm.get(`/api/leads/${id}`).expect(200);
      const types = h.body.history.map((e: { type: string }) => e.type);
      expect(types.at(-1), 'no history entry or alert that auto-switch found nobody').not.toBe('CLOCK_EXPIRED');
    } finally {
      await gm.post(`/api/org/users/${U('dina')}/active`).send({ active: true });
      await setRules({});
    }
  });
});

// ---------------------------------------------------------------------------------------------
describe('6. Fresh vs cold', () => {
  it('FC-01 a cold call stays off the clock at every level', async () => {
    const id = await newLead({ kind: 'COLD' });
    await routeDown(id);
    expect((await lead(id)).clockDeadline).toBeNull();
    const c = await (await as('youssef')).get('/api/leads/counts').expect(200);
    expect(c.body.cold).toBeGreaterThan(0);
  });

  it('FC-02 with "cold calls use the clock" on, cold calls get the clock', async () => {
    await setRules({ coldCallsUseClock: true });
    try {
      const id = await newLead({ kind: 'COLD' });
      expect((await lead(id)).clockDeadline).not.toBeNull();
    } finally {
      await setRules({});
    }
  });
});

// ---------------------------------------------------------------------------------------------
describe('7. History and visibility', () => {
  let id: string;
  beforeAll(async () => {
    id = await newLead();
    await routeDown(id);
  });

  it('VS-01/02 salesman gets no history; every manager gets the full history', async () => {
    const s = await (await as('youssef')).get(`/api/leads/${id}`).expect(200);
    expect(s.body.history).toBeNull();
    expect(JSON.stringify(s.body)).not.toMatch(/"type":"ASSIGNED"/);
    for (const who of ['mahmoud', 'omar', 'director', 'gm', 'ceo']) {
      const r = await (await as(who)).get(`/api/leads/${id}`);
      expect(r.status, who).toBe(200);
      expect(r.body.history?.length, who).toBeGreaterThanOrEqual(4);
    }
  });

  it('VS-03/04 a salesman lists only leads they hold and cannot open others', async () => {
    const r = await (await as('youssef')).get('/api/leads?limit=100').expect(200);
    expect(r.body.items.every((l: { holder: { id: string } | null }) => l.holder?.id === U('youssef'))).toBe(true);
    await (await as('mona')).get(`/api/leads/${id}`).expect(404);
    await (await as('karim')).get(`/api/leads/${id}`).expect(404);
  });

  it('VS-05 TL sees only their team, SM only their unit', async () => {
    await (await as('hady')).get(`/api/leads/${id}`).expect(404);
    await (await as('tarek')).get(`/api/leads/${id}`).expect(404);
    await (await as('nadia')).get(`/api/leads/${id}`).expect(404);
    const hady = await (await as('hady')).get('/api/leads?view=all&limit=100').expect(200);
    expect(hady.body.items.every((l: { team: { id: string } | null }) => l.team?.id === seed.units.team1)).toBe(true);
    const nadia = await (await as('nadia')).get('/api/leads?view=all&limit=100').expect(200);
    expect(nadia.body.items.every((l: { salesManager: { id: string } | null }) => l.salesManager?.id === U('nadia'))).toBe(true);
  });

  it('VS-06 GM in the second company sees none of the first company’s leads', async () => {
    const gm = request.agent(app.getHttpServer());
    // The CEO gives the GM a second role in the other company (the demo data no longer does).
    await db.insert(memberships).values({ userId: U('gm'), companyId: seed.otherCompanyId, orgUnitId: seed.units.otherCompanySales, role: 'GM' });
    await gm.post('/api/auth/login').send({ email: 'gm@nova.test', password: seed.password }).expect(200);
    const sw = await gm.put('/api/auth/company').send({ companyId: seed.otherCompanyId });
    expect([200, 201]).toContain(sw.status);
    await gm.get(`/api/leads/${id}`).expect(404);
    const list = await gm.get('/api/leads?view=all').expect(200);
    expect(list.body.items).toHaveLength(0);
  });

  it('VS-07 Finance sees no leads and no history', async () => {
    const f = await as('finance');
    await f.get(`/api/leads/${id}`).expect(404);
    expect((await f.get('/api/leads?view=all').expect(200)).body.items).toHaveLength(0);
  });

  it('VS-08 deals: salesman only their own', async () => {
    const r = await (await as('karim')).get('/api/deals').expect(200);
    expect(r.body.items.every((d: { salesman: { id: string } }) => d.salesman.id === U('karim'))).toBe(true);
  });

  it('VS-09 dashboards follow the chart', async () => {
    await (await as('hady')).get(`/api/performance/dashboard?scope=TEAM&id=${seed.units.team3}`).expect(403);
    await (await as('hady')).get('/api/performance/dashboard?scope=TEAM').expect(200);
    await (await as('hady')).get('/api/performance/dashboard?scope=SALES_UNIT').expect(404);
    await (await as('nadia')).get(`/api/performance/dashboard?scope=TEAM&id=${seed.units.team3}`).expect(403);
    await (await as('nadia')).get(`/api/performance/dashboard?scope=SALES_UNIT&id=${seed.units.omarUnit}`).expect(403);
    await (await as('omar')).get('/api/performance/dashboard?scope=COMPANY').expect(403);
    await (await as('youssef')).get('/api/performance/dashboard?scope=TEAM').expect(403);
    await (await as('gm')).get('/api/performance/dashboard?scope=COMPANY').expect(200);
    await (await as('director')).get('/api/performance/dashboard?scope=COMPANY').expect(200);
    await (await as('gm')).get('/api/performance/group').expect(403);
    await (await as('ceo')).get('/api/performance/group').expect(200);
  });

  it('VS-10 a team leader cannot change the target of someone outside their team', async () => {
    const r = await (await as('hady'))
      .put('/api/settings/targets')
      .send({ userId: U('youssef'), interestedPerDay: 0, meetingsPerWeek: 0, reason: 'not my team' });
    await (await as('gm')).delete(`/api/settings/targets/${U('youssef')}`);
    expect(r.status, 'Hady (Team 1) set the target of Youssef (Team 3)').toBe(403);
  });

  it('VS-10b a sales manager cannot change the target of someone in another unit', async () => {
    const r = await (await as('nadia'))
      .put('/api/settings/targets')
      .send({ userId: U('karim'), interestedPerDay: 1, meetingsPerWeek: 1 });
    await (await as('gm')).delete(`/api/settings/targets/${U('karim')}`);
    expect(r.status, 'Nadia set the target of Karim (Omar’s unit)').toBe(403);
  });

  it('VS-12 notifications are private to their owner', async () => {
    const mine = await (await as('youssef')).get('/api/notifications').expect(200);
    const nid = mine.body.items[0].id;
    await (await as('karim')).post('/api/notifications/read').send({ ids: [nid] }).expect(201);
    const again = await (await as('youssef')).get('/api/notifications').expect(200);
    expect(again.body.items.find((n: { id: string }) => n.id === nid).readAt ?? null).toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------
describe('8. Targets and roll-ups', () => {
  it('PF-01/02/03 targets add up from salesman to team, unit and company, with personal overrides', async () => {
    const team = await (await as('mahmoud')).get('/api/performance/dashboard?scope=TEAM').expect(200);
    expect(team.body.rows).toHaveLength(4);
    expect(team.body.totals.target).toEqual({ interestedPerDay: 40, meetingsPerWeek: 20 });
    const unit = await (await as('omar')).get('/api/performance/dashboard?scope=SALES_UNIT').expect(200);
    expect(unit.body.totals.target).toEqual({ interestedPerDay: 60, meetingsPerWeek: 30 });
    const co = await (await as('gm')).get('/api/performance/dashboard?scope=COMPANY').expect(200);
    expect(co.body.totals.target).toEqual({ interestedPerDay: 80, meetingsPerWeek: 40 });
    await (await as('mahmoud')).put('/api/settings/targets').send({ userId: U('mona'), interestedPerDay: 5, meetingsPerWeek: 2 }).expect(200);
    const team2 = await (await as('mahmoud')).get('/api/performance/dashboard?scope=TEAM').expect(200);
    expect(team2.body.totals.target).toEqual({ interestedPerDay: 35, meetingsPerWeek: 17 });
    await (await as('mahmoud')).delete(`/api/settings/targets/${U('mona')}`).expect(200);
  });

  it('PF-04 an action shows on the salesman, team, unit and company numbers', async () => {
    const get = async () => ({
      me: (await (await as('mona')).get('/api/performance/me')).body.week.meeting,
      team: (await (await as('mahmoud')).get('/api/performance/dashboard?scope=TEAM')).body.totals.week.meeting,
      unit: (await (await as('omar')).get('/api/performance/dashboard?scope=SALES_UNIT')).body.totals.week.meeting,
      co: (await (await as('gm')).get('/api/performance/dashboard?scope=COMPANY')).body.totals.week.meeting,
    });
    const before = await get();
    const id = await newLead();
    await routeDown(id, 'mona');
    await (await as('mona')).post(`/api/leads/${id}/actions`).send({ action: 'MEETING', meetingAt: new Date(Date.now() + 86_400_000).toISOString(), meetingPlace: 'OFFICE' }).expect(201);
    const after = await get();
    expect(after).toEqual({ me: before.me + 1, team: before.team + 1, unit: before.unit + 1, co: before.co + 1 });
  });
});

// ---------------------------------------------------------------------------------------------
describe('9. Real queue and worker with a 1-minute clock', () => {
  it(
    'TM-02/AS-05 fires at the deadline (not before), then switches team > other team > other SM, each with its own clock',
    async () => {
      await setRules({
        clockMinutes: 1,
        autoSwitch: { sameTeam: { enabled: true, afterMinutes: 0 }, sameUnit: { enabled: true, afterMinutes: 0 }, otherUnit: { enabled: true, afterMinutes: 0 } },
      });
      const worker = new ClockWorker(app.get(EscalationService));
      await worker.onApplicationBootstrap();
      try {
        const id = await newLead();
        await routeDown(id, 'youssef');
        const start = (await lead(id)).assignedAt!.getTime();
        const holders: Array<{ at: number; holder: string | null; stage: string }> = [];
        let last = U('youssef');
        let expiredAt: number | null = null;
        const until = Date.now() + 4.6 * 60_000;
        while (Date.now() < until && holders.length < 3) {
          await new Promise((r) => setTimeout(r, 1000));
          const l = await lead(id);
          if (!expiredAt && l.clockExpiredAt) expiredAt = l.clockExpiredAt.getTime();
          if (l.holderUserId !== last) {
            holders.push({ at: Date.now() - start, holder: l.holderUserId, stage: l.stage });
            last = l.holderUserId!;
          }
        }
        // Read the timeline from the history: each expiry should land 60 s after its hand-off.
        const h = await (await as('gm')).get(`/api/leads/${id}`).expect(200);
        type Ev = { type: string; createdAt: string; data: { toName?: string; level?: number } };
        const ev = (h.body.history as Ev[]).filter((e) => ['ASSIGNED', 'AUTO_SWITCHED', 'CLOCK_EXPIRED'].includes(e.type));
        const t0 = new Date(ev.find((e) => e.type === 'ASSIGNED' && e.data.toName === 'Youssef Magdy')!.createdAt).getTime();
        const line = ev
          .filter((e) => new Date(e.createdAt).getTime() >= t0)
          .map((e) => `${Math.round((new Date(e.createdAt).getTime() - t0) / 100) / 10}s ${e.type}${e.data.toName ? ' -> ' + e.data.toName : ''}`);
        console.log('QA timeline:', line.join(' | '));
        const handoffs = ev.filter((e) => new Date(e.createdAt).getTime() >= t0 && e.type !== 'CLOCK_EXPIRED');
        const expiries = ev.filter((e) => e.type === 'CLOCK_EXPIRED');
        expect(expiries.length, 'expiries').toBe(3);
        for (let i = 0; i < 3; i++) {
          const gap = new Date(expiries[i].createdAt).getTime() - new Date(handoffs[i].createdAt).getTime();
          expect(gap, `expiry ${i + 1} gap`).toBeGreaterThanOrEqual(59_500);
          expect(gap, `expiry ${i + 1} gap`).toBeLessThan(63_000);
        }
        expect(holders.map((h) => h.stage)).toEqual(['SALESMAN', 'TEAM_LEADER', 'SALES_MANAGER']);
        expect(holders[1].holder).toBe(U('hady'));
        expect(holders[2].holder).toBe(U('nadia'));
        void expiredAt;
        void users;
        const alerts = await alertsFor('gm', id);
        expect(alerts.length).toBe(3);
      } finally {
        await worker.onApplicationShutdown();
        await setRules({});
      }
    },
    6 * 60_000,
  );

  it(
    'CB-01/02 a callback left open past its time alerts the salesman, TL, SM and GM; one acted on in time alerts nobody',
    async () => {
      await setRules({ clockMinutes: 1 });
      const worker = new ClockWorker(app.get(EscalationService));
      await worker.onApplicationBootstrap();
      try {
        const missed = await newLead();
        await routeDown(missed, 'mona');
        const done = await newLead();
        await routeDown(done, 'rania');
        const at = new Date(Date.now() + 5000).toISOString();
        await (await as('mona')).post(`/api/leads/${missed}/actions`).send({ action: 'CALL_BACK', callbackAt: at }).expect(201);
        await (await as('rania')).post(`/api/leads/${done}/actions`).send({ action: 'CALL_BACK', callbackAt: at }).expect(201);
        await new Promise((r) => setTimeout(r, 15_000));
        await (await as('rania')).post(`/api/leads/${done}/actions`).send({ action: 'INTERESTED' }).expect(201);
        await new Promise((r) => setTimeout(r, 65_000)); // callback time + 1-minute clock + slack
        for (const who of ['mona', 'mahmoud', 'omar', 'gm']) {
          expect((await alertsFor(who, missed, 'CALLBACK_MISSED')).length, `${who} alerted about the missed callback`).toBe(1);
        }
        for (const who of ['rania', 'mahmoud', 'omar', 'gm']) {
          expect((await alertsFor(who, done, 'CALLBACK_MISSED')).length, `${who}: callback was acted on`).toBe(0);
        }
      } finally {
        await worker.onApplicationShutdown();
        await setRules({});
      }
    },
    3 * 60_000,
  );
});

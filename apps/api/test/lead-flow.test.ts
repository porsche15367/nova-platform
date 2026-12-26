import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { sql } from 'drizzle-orm';
import { newEmployee, resetInfra } from './setup';
import { campaign } from './campaigns';
import { createApp } from '../src/main';
import { seedDemo } from '../src/seed';
import { DB } from '../src/common/tokens';
import type { Db } from '../src/database/db';
import { leadActions, leads } from '../src/database/schema';
import { EscalationService } from '../src/leads/escalation.service';
import { SettingsService } from '../src/settings/settings.service';
import { ClockService } from '../src/clock/clock.service';
import { jobId } from '../src/clock/clock.queue';
import { ClockWorker } from '../src/worker/clock.worker';
import { DEFAULT_RULES } from '@nova/shared';

let app: INestApplication;
let db: Db;
let seed: Awaited<ReturnType<typeof seedDemo>> & { skipped: false };
const agents: Record<string, ReturnType<typeof request.agent>> = {};

async function as(email: string) {
  if (!agents[email]) {
    const ag = request.agent(app.getHttpServer());
    const r = await ag.post('/api/auth/login').send({ email, password: seed.password });
    expect(r.status, `login ${email}`).toBe(200);
    agents[email] = ag;
  }
  return agents[email];
}

async function newLead(phone = '0100 482 1937', name = 'Mariam Adel') {
  const ops = await as('ops@nova.test');
  const r = await ops.post('/api/leads').send({
    phone,
    clientName: name,
    campaignId: await campaign('FACEBOOK'),
    propertyType: 'APARTMENT',
    rooms: 3,
    bathrooms: 2,
    project: 'Mountain View iCity',
    budgetMin: 4_000_000,
    budgetMax: 6_000_000,
  });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body.id as string;
}

/** Ops -> Omar (SM) -> Mahmoud (TL Team 3) -> Youssef (salesman). */
async function routeDown(leadId: string, salesman = 'youssef@nova.test') {
  await (await as('ops@nova.test')).post(`/api/leads/${leadId}/assign`).send({ toUserId: seed.users['omar@nova.test'] }).expect(201);
  await (await as('omar@nova.test')).post(`/api/leads/${leadId}/assign`).send({ toUserId: seed.users['mahmoud@nova.test'] }).expect(201);
  await (await as('mahmoud@nova.test')).post(`/api/leads/${leadId}/assign`).send({ toUserId: seed.users[salesman] }).expect(201);
}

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

describe('lead flow', () => {
  it('signs in and knows the user, their company and roles', async () => {
    const r = await (await as('youssef@nova.test')).get('/api/auth/me').expect(200);
    expect(r.body.name).toBe('Youssef Magdy');
    expect(r.body.activeCompanyId).toBe(seed.companyId);
    expect(r.body.memberships[0].role).toBe('SALESMAN');
  });

  it('refuses wrong passwords and anonymous calls', async () => {
    await request(app.getHttpServer()).post('/api/auth/login').send({ email: 'gm@nova.test', password: 'nope' }).expect(401);
    await request(app.getHttpServer()).get('/api/leads').expect(401);
  });

  it('passes a lead down every level, restarting the clock each time, and logs each step', async () => {
    const id = await newLead();
    const [created] = await db.select().from(leads).where(sql`${leads.id} = ${id}`);
    expect(created.stage).toBe('OPERATIONS');
    expect(created.clockDeadline).not.toBeNull();

    await routeDown(id);
    const [l] = await db.select().from(leads).where(sql`${leads.id} = ${id}`);
    expect(l.stage).toBe('SALESMAN');
    expect(l.holderUserId).toBe(seed.users['youssef@nova.test']);
    expect(l.teamId).toBe(seed.units.team3);
    expect(l.salesManagerId).toBe(seed.users['omar@nova.test']);
    expect(l.teamLeaderId).toBe(seed.users['mahmoud@nova.test']);
    expect(l.clockSeq).toBe(4);

    const tl = await (await as('mahmoud@nova.test')).get(`/api/leads/${id}`).expect(200);
    expect(tl.body.history.map((e: { type: string }) => e.type)).toEqual(['CREATED', 'ASSIGNED', 'ASSIGNED', 'ASSIGNED']);
    expect(tl.body.history[3].data.toName).toBe('Youssef Magdy');
  });

  it('hides history from the salesman and other people’s leads from everyone outside the chain', async () => {
    const [l] = await db.select().from(leads).where(sql`${leads.holderUserId} = ${seed.users['youssef@nova.test']}`);
    const mine = await (await as('youssef@nova.test')).get(`/api/leads/${l.id}`).expect(200);
    expect(mine.body.history).toBeNull();
    await (await as('mona@nova.test')).get(`/api/leads/${l.id}`).expect(404);
    await (await as('hady@nova.test')).get(`/api/leads/${l.id}`).expect(404); // other team's leader
    await (await as('nadia@nova.test')).get(`/api/leads/${l.id}`).expect(404); // other sales manager
    await (await as('gm@nova.test')).get(`/api/leads/${l.id}`).expect(200);
    const fresh = await (await as('youssef@nova.test')).get('/api/leads?view=mine&kind=FRESH').expect(200);
    expect(fresh.body.items).toHaveLength(1);
  });

  it('stops managers handing leads outside their part of the chart', async () => {
    const id = await newLead('01011112222', 'Hesham Ali');
    // A team leader can't take a lead that's still with operations.
    await (await as('mahmoud@nova.test')).post(`/api/leads/${id}/assign`).send({ toUserId: seed.users['youssef@nova.test'] }).expect(404);
    await (await as('ops@nova.test')).post(`/api/leads/${id}/assign`).send({ toUserId: seed.users['omar@nova.test'] }).expect(201);
    // Omar can't send it to a team under Nadia.
    await (await as('omar@nova.test')).post(`/api/leads/${id}/assign`).send({ toUserId: seed.users['tarek@nova.test'] }).expect(403);
    // The GM can send it anywhere, with a reason.
    await (await as('gm@nova.test'))
      .post(`/api/leads/${id}/assign`)
      .send({ toUserId: seed.users['sherif@nova.test'], reason: 'Knows this project' })
      .expect(201);
    const h = await (await as('gm@nova.test')).get(`/api/leads/${id}`).expect(200);
    expect(h.body.history.at(-1)).toMatchObject({ type: 'MOVED', data: { reason: 'Knows this project' } });
  });

  it('records an action, stops the clock and counts it for performance', async () => {
    const [l] = await db.select().from(leads).where(sql`${leads.holderUserId} = ${seed.users['youssef@nova.test']}`);
    const yo = await as('youssef@nova.test');
    await yo.post(`/api/leads/${l.id}/actions`).send({ action: 'INTERESTED', note: 'Wants 3 rooms, ready to view' }).expect(201);
    const [after] = await db.select().from(leads).where(sql`${leads.id} = ${l.id}`);
    expect(after.status).toBe('INTERESTED');
    expect(after.clockDeadline).toBeNull();
    expect(after.clockSeq).toBe(l.clockSeq + 1);

    const perf = await yo.get('/api/performance/me').expect(200);
    expect(perf.body.today.interested).toBe(1);
    expect(perf.body.today.firstActions).toBe(1);
    expect(perf.body.target).toEqual({ interestedPerDay: 10, meetingsPerWeek: 5 });

    const team = await (await as('mahmoud@nova.test')).get('/api/performance/dashboard?scope=TEAM').expect(200);
    expect(team.body.totals.today.interested).toBe(1);
    expect(team.body.totals.target.interestedPerDay).toBe(40); // 4 salesmen x 10
    const unit = await (await as('omar@nova.test')).get('/api/performance/dashboard?scope=SALES_UNIT').expect(200);
    expect(unit.body.rows.find((r: { name: string }) => r.name === 'Team 3').today.interested).toBe(1);
    await yo.get('/api/performance/dashboard?scope=TEAM').expect(403);
  });

  it('needs a date for a callback', async () => {
    const [l] = await db.select().from(leads).where(sql`${leads.holderUserId} = ${seed.users['youssef@nova.test']}`);
    await (await as('youssef@nova.test')).post(`/api/leads/${l.id}/actions`).send({ action: 'CALL_BACK' }).expect(400);
    const at = new Date(Date.now() + 3600_000).toISOString();
    await (await as('youssef@nova.test')).post(`/api/leads/${l.id}/actions`).send({ action: 'CALL_BACK', callbackAt: at }).expect(201);
    const cb = await (await as('youssef@nova.test')).get('/api/leads?view=callbacks').expect(200);
    expect(cb.body.items[0].callbackAt).toBe(at);
  });

  it('needs the 5 contract pages for a deal, then sends it to finance', async () => {
    const [l] = await db.select().from(leads).where(sql`${leads.holderUserId} = ${seed.users['youssef@nova.test']}`);
    const yo = await as('youssef@nova.test');
    await yo
      .post(`/api/leads/${l.id}/actions`)
      .send({ action: 'DONE_DEAL', deal: { unit: 'B4-12', value: 5_200_000 }, contractAttachmentIds: [] })
      .expect(400);
    const ids: string[] = [];
    for (let i = 1; i <= 5; i++) {
      const r = await yo.post('/api/attachments').attach('file', Buffer.from(`%PDF-1.4 page ${i}`), {
        filename: `page${i}.pdf`,
        contentType: 'application/pdf',
      });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      ids.push(r.body.id);
    }
    const r = await yo
      .post(`/api/leads/${l.id}/actions`)
      .send({ action: 'DONE_DEAL', deal: { unit: 'B4-12', value: 5_200_000 }, contractAttachmentIds: ids })
      .expect(201);
    expect(r.body.dealId).toBeTruthy();

    const fin = await (await as('finance@nova.test')).get('/api/deals').expect(200);
    expect(fin.body.items).toHaveLength(1);
    expect(fin.body.items[0].contractPages).toHaveLength(5);
    expect(fin.body.items[0].financeStatus).toBe('SENT_TO_FINANCE');
    const link = await (await as('finance@nova.test')).get(`/api/attachments/${ids[0]}/url`).expect(200);
    const file = await request(app.getHttpServer()).get(link.body.url).expect(200);
    expect(file.body.toString()).toContain('page 1');
    await (await as('mona@nova.test')).get(`/api/attachments/${ids[0]}/url`).expect(403);

    const notes = await (await as('finance@nova.test')).get('/api/notifications').expect(200);
    expect(notes.body.items[0].type).toBe('DEAL_CREATED');
    expect(notes.body.items[0].urgent).toBe(false); // a deal is news, not an action
  });

  it('alerts the whole chain when the clock runs out, then auto-switches inside the team', async () => {
    const settings = app.get(SettingsService);
    await settings.updateRules(seed.companyId, seed.users['gm@nova.test'], {
      ...DEFAULT_RULES,
      autoSwitch: { ...DEFAULT_RULES.autoSwitch, sameTeam: { enabled: true, afterMinutes: 0 } },
    });
    const id = await newLead('01022223333', 'Nour Hany');
    await routeDown(id, 'mona@nova.test');
    // Pretend 15 minutes passed.
    await db.update(leads).set({ clockDeadline: new Date(Date.now() - 1000) }).where(sql`${leads.id} = ${id}`);
    const [l] = await db.select().from(leads).where(sql`${leads.id} = ${id}`);

    const esc = app.get(EscalationService);
    expect(await esc.expire(id, l.clockSeq - 1)).toBe('stale'); // an old job does nothing
    expect(await esc.expire(id, l.clockSeq)).toBe('expired');
    expect(await esc.expire(id, l.clockSeq)).toBe('stale'); // only once

    for (const email of ['mona@nova.test', 'mahmoud@nova.test', 'omar@nova.test', 'director@nova.test', 'gm@nova.test']) {
      const n = await (await as(email)).get('/api/notifications').expect(200);
      const alert = n.body.items.find((x: { type: string; leadId: string }) => x.type === 'CLOCK_EXPIRED' && x.leadId === id);
      expect(alert, email).toBeTruthy();
      expect(alert.body).toContain('Mona Ashraf');
      expect(alert.body).toContain('Team 3');
      expect(alert.body).toContain('Omar Hassan');
      // Salesman, team leader and sales manager get the sound and popup; the Director and GM get a normal alert.
      expect(alert.urgent, email).toBe(['mona@nova.test', 'mahmoud@nova.test', 'omar@nova.test'].includes(email));
    }
    // The new holder's "new lead" alert is urgent too.
    const mine = await (await as('mona@nova.test')).get('/api/notifications').expect(200);
    expect(mine.body.items.find((x: { type: string; leadId: string }) => x.type === 'LEAD_ASSIGNED' && x.leadId === id)?.urgent).toBe(true);
    // A salesman in another team doesn't hear about it.
    const other = await (await as('karim@nova.test')).get('/api/notifications').expect(200);
    expect(other.body.items.some((x: { leadId: string }) => x.leadId === id)).toBe(false);

    // The auto-switch job was planned; run it now.
    const job = await app.get(ClockService).queue.getJob(jobId.autoSwitch(id, l.clockSeq, 1));
    expect(job).toBeTruthy();
    expect(await esc.autoSwitch(id, l.clockSeq, 1)).toBe('switched');
    const [moved] = await db.select().from(leads).where(sql`${leads.id} = ${id}`);
    expect(moved.stage).toBe('SALESMAN');
    expect(moved.teamId).toBe(seed.units.team3);
    expect(moved.holderUserId).not.toBe(seed.users['mona@nova.test']);
    expect(moved.autoSwitchLevel).toBe(1);
    // Mona no longer has it, so her "no action" alert stops being urgent; the team leader's stays.
    const urgentFor = async (email: string) =>
      (await (await as(email)).get('/api/notifications').expect(200)).body.items.find(
        (x: { type: string; leadId: string }) => x.type === 'CLOCK_EXPIRED' && x.leadId === id,
      )?.urgent;
    expect(await urgentFor('mona@nova.test')).toBe(false);
    expect(await urgentFor('mahmoud@nova.test')).toBe(true);
    expect(moved.clockExpiredAt).toBeNull();
    expect(moved.clockDeadline).not.toBeNull();

    const h = await (await as('gm@nova.test')).get(`/api/leads/${id}`).expect(200);
    const last = h.body.history.at(-1);
    expect(last.type).toBe('AUTO_SWITCHED');
    expect(last.actor).toBeNull();
    expect(h.body.history.map((e: { type: string }) => e.type)).toContain('CLOCK_EXPIRED');
  });

  it('fires the expiry through the real queue and worker', async () => {
    const id = await newLead('01044445555', 'Queue Test');
    await db.update(leads).set({ clockDeadline: new Date(Date.now() - 1000) }).where(sql`${leads.id} = ${id}`);
    const [l] = await db.select().from(leads).where(sql`${leads.id} = ${id}`);
    // Replace the 15 minute job with one that is due now.
    await app.get(ClockService).cancelExpiry(id, l.clockSeq);
    await app.get(ClockService).scheduleExpiry(id, l.clockSeq, l.clockDeadline!);
    const worker = new ClockWorker(app.get(EscalationService));
    await worker.onApplicationBootstrap();
    try {
      let expired = null;
      for (let i = 0; i < 50 && !expired; i++) {
        await new Promise((r) => setTimeout(r, 100));
        [{ clockExpiredAt: expired }] = await db.select({ clockExpiredAt: leads.clockExpiredAt }).from(leads).where(sql`${leads.id} = ${id}`);
      }
      expect(expired).not.toBeNull();
      // Left in Operations, the alert reaches the GM.
      const n = await (await as('gm@nova.test')).get('/api/notifications').expect(200);
      expect(n.body.items.some((x: { type: string; leadId: string }) => x.type === 'CLOCK_EXPIRED' && x.leadId === id)).toBe(true);
    } finally {
      await worker.onApplicationShutdown();
    }
  });

  it('keeps cold calls off the clock unless the rules turn it on', async () => {
    const ops = await as('ops@nova.test');
    const r = await ops.post('/api/leads').send({ phone: '01033334444', clientName: 'Cold One', source: 'OTHER', kind: 'COLD' }).expect(201);
    const [l] = await db.select().from(leads).where(sql`${leads.id} = ${r.body.id}`);
    expect(l.clockDeadline).toBeNull();
  });

  it('finds an existing client by phone in any format, and can send the new request to their salesman', async () => {
    const ops = await as('ops@nova.test');
    const check = await ops.get('/api/leads/check-phone').query({ phone: '+20 100 482 1937' }).expect(200);
    expect(check.body.client.name).toBe('Mariam Adel');
    // Her first request closed as a done deal; operations still sees who handled it.
    expect(check.body.requests[0]).toMatchObject({ status: 'DONE_DEAL', salesman: { name: 'Youssef Magdy' } });
    const r = await ops
      .post('/api/leads')
      .send({ phone: '01004821937', clientName: 'Mariam Adel', campaignId: await campaign('HOTLINE'), propertyType: 'VILLA', sendToSalesmanId: seed.users['youssef@nova.test'] })
      .expect(201);
    expect(r.body.existingClient).toBe(true);
    const [l] = await db.select().from(leads).where(sql`${leads.id} = ${r.body.id}`);
    expect(l.holderUserId).toBe(seed.users['youssef@nova.test']);
    expect(l.clientId).toBe(check.body.client.id);
  });

  it('never lets anyone edit or delete history', async () => {
    const cause = (p: Promise<unknown>) => p.then(() => 'no error', (e: Error & { cause?: Error }) => e.cause?.message ?? e.message);
    expect(await cause(db.execute(sql`update lead_events set type = 'NOTE'`))).toMatch(/append-only/);
    expect(await cause(db.execute(sql`delete from lead_events`))).toMatch(/append-only/);
  });

  it('lets only the CEO place someone in a second company', async () => {
    const gm = await as('gm@nova.test');
    const body = { userId: seed.users['mona@nova.test'], companyId: seed.otherCompanyId, orgUnitId: seed.units.otherCompanySales, role: 'OPERATIONS' };
    await gm.post('/api/org/memberships').send(body).expect(403);
    await (await as('ceo@nova.test')).post('/api/org/memberships').send(body).expect(201);
    const me = await (await as('mona@nova.test')).get('/api/auth/me').expect(200);
    expect(me.body.memberships.map((m: { companyName: string }) => m.companyName).sort()).toEqual([
      'Nova Developments',
      'Nova Real Estate Marketing',
    ]);
    const group = await (await as('ceo@nova.test')).get('/api/performance/group').expect(200);
    const names = group.body.map((c: { name: string }) => c.name);
    expect(names).toEqual(expect.arrayContaining(['Nova Developments', 'Nova Real Estate Marketing', 'Nova Logistics']));
    expect(names).toHaveLength(11);
  });
});

describe('people admin', () => {
  const login = async (email: string, password: string) => {
    const ag = request.agent(app.getHttpServer());
    const r = await ag.post('/api/auth/login').send({ email, password });
    return { ag, status: r.status };
  };

  it('lets the GM add a salesman who can sign in, and keeps the list away from salesmen', async () => {
    const gm = await as('gm@nova.test');
    const r = await gm
      .post('/api/org/users')
      .send({ employeeId: await newEmployee(db, seed.companyId, 'Nour Saad'), email: 'Nour@nova.test', password: 'first-pass-123', orgUnitId: seed.units.team3, role: 'SALESMAN' })
      .expect(201);
    expect(r.body.email).toBe('nour@nova.test');
    expect((await login('nour@nova.test', 'first-pass-123')).status).toBe(200);
    const people = await gm.get('/api/org/people').expect(200);
    const nour = people.body.items.find((p: { email: string }) => p.email === 'nour@nova.test');
    expect(nour).toMatchObject({ isActive: true, openLeads: 0, roles: [{ role: 'SALESMAN', orgUnitId: seed.units.team3 }] });
    await (await as('youssef@nova.test')).get('/api/org/people').expect(403);
  });

  it('does not leave a login behind when the placement is wrong', async () => {
    const gm = await as('gm@nova.test');
    const body = { employeeId: await newEmployee(db, seed.companyId, 'Wrong Place'), email: 'wrong@nova.test', password: 'first-pass-123', orgUnitId: seed.units.omarUnit, role: 'SALESMAN' };
    await gm.post('/api/org/users').send(body).expect(400);
    await gm.post('/api/org/users').send({ ...body, orgUnitId: seed.units.team1 }).expect(201);
  });

  it('signs a person out everywhere when their password is reset', async () => {
    const gm = await as('gm@nova.test');
    const before = await login('nour@nova.test', 'first-pass-123');
    await before.ag.get('/api/auth/me').expect(200);
    await gm.post(`/api/org/users/${(await idOf('nour@nova.test'))}/password`).send({ password: 'short' }).expect(400);
    await gm.post(`/api/org/users/${(await idOf('nour@nova.test'))}/password`).send({ password: 'second-pass-456' }).expect(201);
    await before.ag.get('/api/auth/me').expect(401);
    expect((await login('nour@nova.test', 'first-pass-123')).status).toBe(401);
    expect((await login('nour@nova.test', 'second-pass-456')).status).toBe(200);
  });

  it('turns a login off and on, but not your own and not the CEO’s', async () => {
    const gm = await as('gm@nova.test');
    const id = await idOf('nour@nova.test');
    const s = await login('nour@nova.test', 'second-pass-456');
    await gm.post(`/api/org/users/${id}/active`).send({ active: false }).expect(201);
    await s.ag.get('/api/auth/me').expect(401);
    expect((await login('nour@nova.test', 'second-pass-456')).status).toBe(401);
    await gm.post(`/api/org/users/${id}/active`).send({ active: true }).expect(201);
    expect((await login('nour@nova.test', 'second-pass-456')).status).toBe(200);
    await gm.post(`/api/org/users/${seed.users['gm@nova.test']}/active`).send({ active: false }).expect(400);
    await gm.patch(`/api/org/users/${seed.users['ceo@nova.test']}`).send({ name: 'Someone Else' }).expect(403);
  });

  it('moves a person between teams, and keeps one leader per team', async () => {
    const gm = await as('gm@nova.test');
    const people = (await gm.get('/api/org/people').expect(200)).body.items as Array<{ email: string; roles: Array<{ membershipId: string }> }>;
    const nour = people.find((p) => p.email === 'nour@nova.test')!;
    const m = nour.roles[0].membershipId;
    await gm.patch(`/api/org/memberships/${m}`).send({ orgUnitId: seed.units.team1, role: 'TEAM_LEADER' }).expect(409);
    const moved = await gm.patch(`/api/org/memberships/${m}`).send({ orgUnitId: seed.units.team1, role: 'SALESMAN' }).expect(200);
    const after = (await gm.get('/api/org/people').expect(200)).body.items.find((p: { email: string }) => p.email === 'nour@nova.test');
    expect(after.roles).toEqual([{ membershipId: moved.body.id, role: 'SALESMAN', orgUnitId: seed.units.team1 }]);
  });

  it('renames units, removes only empty ones, and keeps other companies’ trees private', async () => {
    const gm = await as('gm@nova.test');
    await gm.patch(`/api/org/units/${seed.units.team3}`).send({ name: 'Team Three' }).expect(200);
    await gm.delete(`/api/org/units/${seed.units.team3}`).expect(409);
    const fresh = await gm.post('/api/org/units').send({ parentId: seed.units.omarUnit, kind: 'TEAM', name: 'Team 9' }).expect(201);
    await gm.delete(`/api/org/units/${fresh.body.id}`).expect(200);
    await gm.get('/api/org/tree').query({ companyId: seed.otherCompanyId }).expect(403);
    const ceo = await as('ceo@nova.test');
    const other = await ceo.get('/api/org/tree').query({ companyId: seed.otherCompanyId }).expect(200);
    expect(other.body.units.some((u: { id: string }) => u.id === seed.units.otherCompanySales)).toBe(true);
  });
});

describe('auto-switch tries and missed callbacks', () => {
  const expireNow = async (id: string) => {
    await db.update(leads).set({ clockDeadline: new Date(Date.now() - 1000) }).where(sql`${leads.id} = ${id}`);
    const [l] = await db.select().from(leads).where(sql`${leads.id} = ${id}`);
    expect(await app.get(EscalationService).expire(id, l.clockSeq)).toBe('expired');
    return l.clockSeq;
  };
  const planned = async (id: string, seq: number, level: number) =>
    !!(await app.get(ClockService).queue.getJob(jobId.autoSwitch(id, seq, level)));

  it('tries as many teammates as the rules say before going to another team', async () => {
    const settings = app.get(SettingsService);
    await settings.updateRules(seed.companyId, seed.users['gm@nova.test'], {
      ...DEFAULT_RULES,
      autoSwitch: {
        sameTeam: { enabled: true, afterMinutes: 0, maxSalesmen: 2 },
        sameUnit: { enabled: true, afterMinutes: 0 },
        otherUnit: { enabled: false, afterMinutes: 0 },
      },
    });
    try {
      const esc = app.get(EscalationService);
      const id = await newLead('01055550001', 'Tries Test');
      await routeDown(id);
      let seq = await expireNow(id);
      expect(await planned(id, seq, 1)).toBe(true);
      expect(await esc.autoSwitch(id, seq, 1)).toBe('switched');
      seq = await expireNow(id); // first teammate idle: a second teammate is next
      expect(await planned(id, seq, 1)).toBe(true);
      expect(await planned(id, seq, 2)).toBe(false);
      expect(await esc.autoSwitch(id, seq, 1)).toBe('switched');
      const [l] = await db.select().from(leads).where(sql`${leads.id} = ${id}`);
      expect(l.stage).toBe('SALESMAN');
      expect(l.teamId).toBe(seed.units.team3);
      seq = await expireNow(id); // two teammates tried: now another team
      expect(await planned(id, seq, 1)).toBe(false);
      expect(await planned(id, seq, 2)).toBe(true);
    } finally {
      await settings.updateRules(seed.companyId, seed.users['gm@nova.test'], DEFAULT_RULES);
    }
  });

  it('tells the salesman, team leader, sales manager and GM when a callback is still open after its time', async () => {
    const id = await newLead('01055550002', 'Callback Test');
    await routeDown(id);
    const callbackAt = new Date(Date.now() + 5 * 60_000).toISOString();
    await (await as('youssef@nova.test')).post(`/api/leads/${id}/actions`).send({ action: 'CALL_BACK', callbackAt }).expect(201);
    const [act] = await db.select().from(leadActions).where(sql`${leadActions.leadId} = ${id}`);
    const esc = app.get(EscalationService);
    expect(await esc.callbackDue(id, act.id)).toBe('sent');
    expect(await app.get(ClockService).queue.getJob(jobId.callbackMissed(act.id))).toBeTruthy();
    expect(await esc.callbackMissed(id, act.id)).toBe('sent');
    const missed = async (email: string) =>
      (await (await as(email)).get('/api/notifications?limit=100').expect(200)).body.items.filter(
        (n: { type: string; leadId: string }) => n.type === 'CALLBACK_MISSED' && n.leadId === id,
      ).length;
    for (const email of ['youssef@nova.test', 'mahmoud@nova.test', 'omar@nova.test', 'gm@nova.test']) expect(await missed(email), email).toBe(1);
    expect(await missed('karim@nova.test')).toBe(0);
    const h = await (await as('gm@nova.test')).get(`/api/leads/${id}`).expect(200);
    expect(h.body.history.at(-1).type).toBe('CALLBACK_MISSED');
    // Once the salesman acts, a late job does nothing.
    await (await as('youssef@nova.test')).post(`/api/leads/${id}/actions`).send({ action: 'INTERESTED' }).expect(201);
    expect(await esc.callbackMissed(id, act.id)).toBe('stale');
  });
});

async function idOf(email: string) {
  const people = (await (await as('gm@nova.test')).get('/api/org/people').expect(200)).body.items as Array<{ email: string; userId: string }>;
  return people.find((p) => p.email === email)!.userId;
}

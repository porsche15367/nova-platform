/**
 * Server-side paging: cursors are tied to the person, company and filters they were made for, pages never overlap
 * or skip, bad cursors are a clean 400, and Deals keeps stable numbered pages frozen at asOf.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { resetInfra } from './setup';
import { campaign } from './campaigns';
import { createApp } from '../src/main';
import { seedDemo } from '../src/seed';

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

const LEADS = 7;
beforeAll(async () => {
  await resetInfra();
  app = await createApp();
  await app.init();
  seed = (await seedDemo(app.get((await import('../src/common/tokens')).DB), 'paging-password-123')) as typeof seed;
  const ops = await as('ops');
  for (let i = 0; i < LEADS; i++) {
    const r = await ops
      .post('/api/leads')
      .send({ phone: `0109${String(3000000 + i * 53).slice(-7)}`, clientName: `Page ${i}`, campaignId: await campaign('FACEBOOK'), propertyType: 'APARTMENT' });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    for (const [by, who] of [['ops', 'omar'], ['omar', 'mahmoud'], ['mahmoud', 'youssef']] as const) {
      await (await as(by)).post(`/api/leads/${r.body.id}/assign`).send({ toUserId: U(who) }).expect(201);
    }
  }
});

afterAll(async () => {
  await app?.close();
});

async function walk(who: string, url: string, q: Record<string, string>) {
  const ag = await as(who);
  const ids: string[] = [];
  let cursor: string | undefined;
  for (let n = 0; n < 50; n++) {
    const r = await ag.get(url).query({ ...q, ...(cursor ? { cursor } : {}) }).expect(200);
    ids.push(...r.body.items.map((x: { id: string }) => x.id));
    cursor = r.body.nextCursor ?? undefined;
    if (!cursor) break;
  }
  return ids;
}

describe('keyset pages', () => {
  it('walks every view in pages of 2 with no overlap and nothing missed', async () => {
    for (const [who, q] of [
      ['youssef', { view: 'myLeads' }],
      ['ops', {}],
      ['omar', { view: 'mine' }],
    ] as const) {
      const full = (await (await as(who)).get('/api/leads').query({ ...q, limit: '100' }).expect(200)).body.items.map((x: { id: string }) => x.id);
      const paged = await walk(who, '/api/leads', { ...q, limit: '2' });
      expect(new Set(paged).size, `${who} no duplicates`).toBe(paged.length);
      expect(paged, `${who} same order as one big page`).toEqual(full);
    }
  });

  it('defaults to 50 and refuses more than 100', async () => {
    const y = await as('youssef');
    await y.get('/api/leads').query({ limit: '101' }).expect(400);
    await y.get('/api/leads').query({ limit: '0' }).expect(400);
    const r = await y.get('/api/leads').query({ view: 'myLeads' }).expect(200);
    expect(r.body.items.length).toBeLessThanOrEqual(50);
    expect(r.body).toHaveProperty('nextCursor');
  });

  it('pages notifications without overlap', async () => {
    const full = (await (await as('youssef')).get('/api/notifications').query({ limit: '100' }).expect(200)).body.items.map((x: { id: string }) => x.id);
    expect(full.length).toBeGreaterThanOrEqual(LEADS);
    const paged = await walk('youssef', '/api/notifications', { limit: '3' });
    expect(paged).toEqual(full);
  });
});

describe('bad and foreign cursors', () => {
  const firstCursor = async () => {
    const r = await (await as('youssef')).get('/api/leads').query({ view: 'myLeads', limit: '2' }).expect(200);
    expect(r.body.nextCursor).toBeTruthy();
    return r.body.nextCursor as string;
  };

  it('rejects garbage, oversized and tampered cursors with INVALID_CURSOR', async () => {
    const y = await as('youssef');
    for (const cursor of ['not-a-cursor', 'eyJ2IjpbXX0', Buffer.from(JSON.stringify({ v: ['x'], f: 'x', extra: 1 })).toString('base64url')]) {
      const r = await y.get('/api/leads').query({ view: 'myLeads', cursor }).expect(400);
      expect(r.body.code ?? r.body.message?.code, cursor).toBe('INVALID_CURSOR');
    }
    await y.get('/api/leads').query({ view: 'myLeads', cursor: 'a'.repeat(1025) }).expect(400);
  });

  it('refuses a real cursor whose values were edited, with INVALID_CURSOR rather than a database error', async () => {
    const y = await as('youssef');
    const real = (await y.get('/api/leads').query({ view: 'myLeads', limit: '2' }).expect(200)).body.nextCursor as string;
    const { v, f } = JSON.parse(Buffer.from(real, 'base64url').toString('utf8')) as { v: (string | null)[]; f: string };
    const edits: (string | null)[][] = [
      v.map((x, i) => (i === v.length - 1 ? 'zzz' : x)), // the id
      v.map((x, i) => (i === 2 ? 'not-a-date' : x)), // assigned_at
      v.map((x, i) => (i === v.length - 1 ? "x' or '1'='1" : x)),
      v.map((x, i) => (i === v.length - 1 ? null : x)), // the id is NOT NULL
    ];
    for (const e of edits) {
      const cursor = Buffer.from(JSON.stringify({ v: e, f })).toString('base64url');
      const r = await y.get('/api/leads').query({ view: 'myLeads', limit: '2', cursor });
      expect(r.status, JSON.stringify(e)).toBe(400);
      expect(r.body.code ?? r.body.message?.code).toBe('INVALID_CURSOR');
    }
    // Over the size limit: the same code, not a generic validation error.
    const big = await y.get('/api/leads').query({ view: 'myLeads', cursor: 'a'.repeat(3000) }).expect(400);
    expect(big.body.code ?? big.body.message?.code).toBe('INVALID_CURSOR');
  });

  it('refuses a cursor reused with other filters', async () => {
    const c = await firstCursor();
    await (await as('youssef')).get('/api/leads').query({ view: 'myLeads', open: 'true', limit: '2', cursor: c }).expect(400);
  });

  it("refuses another person's cursor", async () => {
    const c = await firstCursor();
    await (await as('mona')).get('/api/leads').query({ view: 'myLeads', limit: '2', cursor: c }).expect(400);
  });

  it('refuses a cursor from another company', async () => {
    const ceo = await as('ceo');
    const r = await ceo.get('/api/leads').query({ limit: '2' }).expect(200);
    expect(r.body.nextCursor).toBeTruthy();
    await ceo.put('/api/auth/company').send({ companyId: seed.otherCompanyId }).expect(200);
    try {
      await ceo.get('/api/leads').query({ limit: '2', cursor: r.body.nextCursor }).expect(400);
      expect((await ceo.get('/api/leads').query({ limit: '100' }).expect(200)).body.items).toHaveLength(0);
    } finally {
      await ceo.put('/api/auth/company').send({ companyId: seed.companyId }).expect(200);
    }
  });
});

describe('Deals: numbered pages frozen at asOf', () => {
  it('returns page, limit, asOf and a total only when asked', async () => {
    const f = await as('finance');
    const a = (await f.get('/api/deals').expect(200)).body;
    expect(a).toMatchObject({ page: 1, limit: 50, total: null });
    expect(Date.parse(a.asOf)).not.toBeNaN();
    const b = (await f.get('/api/deals').query({ total: 'true', asOf: a.asOf }).expect(200)).body;
    expect(typeof b.total).toBe('number');
  });

  it('hides deals made after asOf and counts them as newer', async () => {
    const f = await as('finance');
    const now = (await f.get('/api/deals').query({ total: 'true' }).expect(200)).body;
    const past = (await f.get('/api/deals').query({ total: 'true', asOf: '2000-01-01T00:00:00.000Z' }).expect(200)).body;
    expect(past.items).toHaveLength(0);
    expect(past.total).toBe(0);
    expect(past.newer).toBe(now.total);
  });

  it('refuses pages past 10,000 rows', async () => {
    const r = await (await as('finance')).get('/api/deals').query({ page: '101', limit: '100' }).expect(400);
    expect(r.body.code ?? r.body.message?.code).toBe('PAGE_TOO_FAR');
    await (await as('finance')).get('/api/deals').query({ page: '100', limit: '100' }).expect(200);
  });
});

describe('server counts and lookups that replace client-side totals', () => {
  it('counts the Operations queue and those near the 5 minute limit', async () => {
    const r = (await (await as('ops')).get('/api/leads/waiting-count').expect(200)).body;
    const all = await walk('ops', '/api/leads', { view: 'waiting', limit: '100' });
    expect(r.total).toBe(all.length);
    expect(r.nearLimit).toBeLessThanOrEqual(r.total);
  });

  it('sums the inventory header on the server', async () => {
    const r = (await (await as('ops')).get('/api/inventory/summary').expect(200)).body;
    expect(r).toEqual({ developers: expect.any(Number), projects: expect.any(Number), properties: expect.any(Number), available: expect.any(Number), reserved: expect.any(Number), sold: expect.any(Number) });
    expect(r.available + r.reserved + r.sold).toBeLessThanOrEqual(r.properties);
  });

  it('filters people to active logins on the server and finds one by id', async () => {
    const gm = await as('gm');
    // Turn one login off so the filter has something to leave out.
    await gm.post(`/api/org/users/${U('hana')}/active`).send({ active: false }).expect(201);
    expect((await gm.get('/api/org/people').query({ userId: U('hana') }).expect(200)).body.items[0].isActive).toBe(false);
    const active = (await gm.get('/api/org/people').query({ active: 'true', limit: '100' }).expect(200)).body.items as Array<{ userId: string; isActive: boolean }>;
    const everyone = (await gm.get('/api/org/people').query({ limit: '100' }).expect(200)).body.items as Array<{ userId: string; isActive: boolean }>;
    expect(active.every((p) => p.isActive)).toBe(true);
    expect(active.map((p) => p.userId)).toEqual(everyone.filter((p) => p.isActive).map((p) => p.userId));
    const one = (await gm.get('/api/org/people').query({ userId: U('youssef') }).expect(200)).body.items;
    expect(one).toHaveLength(1);
    expect(one[0].userId).toBe(U('youssef'));
  });
});

describe('long text keys and capped pickers', () => {
  it('pages past a developer whose name is far longer than 64 characters', async () => {
    const ops = await as('ops');
    const long = 'Developer with a very long registered name, past the old 64 character cap'; // with the prefix: about 95 characters
    // Sorted by name the long one comes second, so it is the last row of the first page of 2 and its name is the cursor.
    for (const name of ['AAA paging one', 'AAA paging two', `AAA paging three ${long}`, 'AAA paging zz four']) {
      await ops.post('/api/inventory/developers').send({ name }).expect(201);
    }
    const ids: string[] = [];
    let cursor: string | undefined;
    for (let n = 0; n < 20; n++) {
      const r = await ops.get('/api/inventory/developers').query({ q: 'AAA paging', limit: '2', ...(cursor ? { cursor } : {}) }).expect(200);
      ids.push(...r.body.items.map((d: { id: string }) => d.id));
      cursor = r.body.nextCursor ?? undefined;
      if (!cursor) break;
    }
    expect(ids).toHaveLength(4);
    expect(new Set(ids).size).toBe(4);
  });

  it('counts the units a deal picker can show, with the same search', async () => {
    const ops = await as('ops');
    const all = (await ops.get('/api/inventory/properties/count').expect(200)).body.total as number;
    const page = (await ops.get('/api/inventory/properties').query({ limit: '100' }).expect(200)).body.items as unknown[];
    expect(all).toBeGreaterThanOrEqual(page.length);
    const none = (await ops.get('/api/inventory/properties/count').query({ q: 'no-such-unit-zzz' }).expect(200)).body.total;
    expect(none).toBe(0);
    await ops.get('/api/inventory/properties/count').query({ forLead: 'not-a-uuid' }).expect(400);
  });

  it('caps "newer" deals at 100', async () => {
    const r = (await (await as('finance')).get('/api/deals').query({ asOf: '2000-01-01T00:00:00.000Z' }).expect(200)).body;
    expect(r.newer).toBeLessThanOrEqual(100);
  });
});

describe('integer cursor values', () => {
  it('refuses bigint and int values outside their range with INVALID_CURSOR', async () => {
    const { decodeCursor, encodeCursor } = await import('../src/common/page');
    const { leadEvents } = await import('../src/database/schema');
    const big = [{ col: leadEvents.id, dir: 'desc' as const, cast: 'bigint' as const }];
    const int = [{ col: leadEvents.id, dir: 'desc' as const, cast: 'int' as const }];
    expect(decodeCursor(encodeCursor(['9223372036854775807'], 'h'), 'h', big)).toEqual(['9223372036854775807']);
    expect(decodeCursor(encodeCursor(['-9223372036854775808'], 'h'), 'h', big)).toEqual(['-9223372036854775808']);
    for (const v of ['9223372036854775808', '9999999999999999999', '-9223372036854775809', '12.5', '1e3']) {
      expect(() => decodeCursor(encodeCursor([v], 'h'), 'h', big), v).toThrow(expect.objectContaining({ status: 400 }));
    }
    expect(decodeCursor(encodeCursor(['2147483647'], 'h'), 'h', int)).toEqual(['2147483647']);
    for (const v of ['2147483648', '-2147483649']) {
      expect(() => decodeCursor(encodeCursor([v], 'h'), 'h', int), v).toThrow(expect.objectContaining({ status: 400 }));
    }
  });
});

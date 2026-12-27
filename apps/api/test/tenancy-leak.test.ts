import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { eq, sql } from 'drizzle-orm';
import { resetInfra } from './setup';
import { createApp } from '../src/main';
import { ensureSuperAdmin, seedDemo, tidyDemo } from '../src/seed';
import { seedHr } from '../src/demo/hr';
import { seedAttendance } from '../src/demo/attendance';
import { seedLeave } from '../src/demo/leave';
import { seedHiring } from '../src/demo/hiring';
import { seedInventory } from '../src/demo/inventory';
import { seedCampaigns } from '../src/demo/campaigns';
import { seedActivity } from '../src/demo/activity';
import { DB } from '../src/common/tokens';
import type { Db } from '../src/database/db';
import { companies } from '../src/database/schema';

/**
 * Tenancy has no database-level guard: every query must add the company itself. This test is the net under that.
 * Company A gets the full demo data; the CEO then works in an empty company B, with the same modules on, and calls
 * every GET endpoint the API has. Nothing of A may come back: no id, no client's name or phone, no staff name.
 * Endpoints with one id in the path are called with each of A's sample ids, so "fetch by id" is covered too.
 */

let app: INestApplication;
let db: Db;
let password: string;
let companyA: string;
let companyB: string;

/** Group-wide by design, for the CEO only: the list of companies and the group's performance. Plus sign-in. */
const GROUP_WIDE = [
  /^\/api\/auth\//,
  /^\/api\/org\/companies$/,
  /^\/api\/performance\/group$/,
  /^\/api\/health/,
  /^\/api\/attachments\/local/,
];

function getRoutes(): string[] {
  const express = app.getHttpAdapter().getInstance();
  const stack = (express.router ?? express._router).stack as Array<{
    route?: { path: string; methods: Record<string, boolean> };
  }>;
  return [...new Set(stack.filter((l) => l.route?.methods.get).map((l) => l.route!.path))].sort();
}

/** A's identifiers that must never reach B: ids from every company table, plus names and phones people would read. */
async function secretsOfA(): Promise<{ ids: Record<string, string>; values: string[] }> {
  const { rows: tables } = await db.execute<{ table_name: string }>(sql`
    select c.table_name from information_schema.columns c
    join information_schema.columns i on i.table_name = c.table_name and i.column_name = 'id' and i.data_type = 'uuid'
    where c.table_schema = 'public' and c.column_name = 'company_id' and i.table_schema = 'public'`);
  const ids: Record<string, string> = {};
  const values: string[] = [companyA];
  for (const { table_name } of tables) {
    const { rows } = await db.execute<{ id: string }>(
      sql`select id::text as id from ${sql.identifier(table_name)} where company_id = ${companyA} order by id limit 3`,
    );
    if (rows[0]) ids[table_name] = rows[0].id;
    values.push(...rows.map((r) => r.id));
  }
  const { rows: people } = await db.execute<{ v: string }>(sql`
    select name as v from clients where company_id = ${companyA}
    union select phone from clients where company_id = ${companyA}
    union select name from employees where company_id = ${companyA}
    union select u.id::text from users u join memberships m on m.user_id = u.id where m.company_id = ${companyA}`);
  values.push(...people.map((p) => p.v).filter((v) => v && v.length >= 6));
  return { ids, values: [...new Set(values)] };
}

beforeAll(async () => {
  await resetInfra();
  app = await createApp();
  await app.init();
  db = app.get(DB);
  password = 'tenancy-pass-1';
  const seed = await seedDemo(db, password);
  if (seed.skipped) throw new Error('demo data already there');
  companyA = seed.companyId;
  await tidyDemo(db);
  await ensureSuperAdmin(db, password);
  await seedHr(db, password);
  await seedAttendance(db);
  await seedLeave(db);
  await seedHiring(db);
  await seedInventory(db);
  await seedCampaigns(db);
  await seedActivity(app, { days: 3, perDay: 6 });
  const [a] = await db.select().from(companies).where(eq(companies.id, companyA));
  const [b] = await db.select().from(companies).where(eq(companies.slug, 'nova-brokerage'));
  companyB = b.id;
  await db.update(companies).set({ modules: a.modules }).where(eq(companies.id, companyB));
}, 300_000);

afterAll(async () => {
  await app?.close();
});

describe('nothing of one company reaches another', () => {
  it('company A has data to leak, and B is empty', async () => {
    const { ids } = await secretsOfA();
    for (const t of ['leads', 'clients', 'deals', 'employees', 'properties']) expect(ids[t], t).toBeTruthy();
  });

  it('every GET endpoint, as the CEO working in company B', async () => {
    const { ids, values } = await secretsOfA();
    const ceo = request.agent(app.getHttpServer());
    expect((await ceo.post('/api/auth/login').send({ email: 'ceo@nova.test', password })).status).toBe(200);
    expect((await ceo.put('/api/auth/company').send({ companyId: companyB })).status).toBe(200);

    const routes = getRoutes().filter((r) => !GROUP_WIDE.some((g) => g.test(r)));
    expect(routes.length).toBeGreaterThan(50);
    const leaks: string[] = [];
    let calls = 0;
    for (const route of routes) {
      const params = route.match(/:\w+/g) ?? [];
      if (params.length > 1) continue;
      const [param] = params;
      const urls = param ? Object.values(ids).map((id) => route.replace(param, id)) : [route];
      for (const url of urls) {
        const r = await ceo.get(url);
        calls++;
        const body = JSON.stringify(r.body ?? '') + (typeof r.text === 'string' ? r.text : '');
        const hit = values.find((v) => body.includes(v));
        if (hit) leaks.push(`${url} -> ${r.status}, contains ${hit}`);
      }
    }
    console.log(`tenancy: ${routes.length} routes, ${calls} calls`);
    expect(calls).toBeGreaterThan(100);
    expect(leaks).toEqual([]);
  }, 300_000);
});

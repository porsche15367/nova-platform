/** A price list from Excel: what it adds, what it updates, what it leaves alone, and what it reports. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { INestApplication } from '@nestjs/common';
import type { PropertyItem, UnitImportResult, UnitImportRow } from '@nova/shared';
import request from 'supertest';
import { resetInfra } from './setup';
import { campaign } from './campaigns';
import { createApp } from '../src/main';
import { seedDemo } from '../src/seed';
import { DB } from '../src/common/tokens';

let app: INestApplication;
let seed: Awaited<ReturnType<typeof seedDemo>> & { skipped: false };
const agents: Record<string, ReturnType<typeof request.agent>> = {};

async function as(who: string) {
  if (!agents[who]) {
    const ag = request.agent(app.getHttpServer());
    await ag.post('/api/auth/login').send({ email: `${who}@nova.test`, password: seed.password }).expect(200);
    agents[who] = ag;
  }
  return agents[who];
}

async function send(rows: UnitImportRow[], apply = true) {
  const r = await (await as('ops')).post('/api/inventory/import').send({ rows, apply });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body as UnitImportResult;
}
const units = async (q: string) => (await (await as('ops')).get(`/api/inventory/properties?limit=100&q=${encodeURIComponent(q)}`).expect(200)).body.items as PropertyItem[];
const row = (n: number, code: string, more: Partial<UnitImportRow> = {}): UnitImportRow => ({
  row: n, developer: 'Import Dev', project: 'Import Park', code, propertyType: 'APARTMENT', price: 5_000_000, ...more,
});

beforeAll(async () => {
  await resetInfra();
  app = await createApp();
  await app.init();
  seed = (await seedDemo(app.get(DB), 'import-password-123')) as typeof seed;
});
afterAll(async () => {
  await app?.close();
});

describe('importing units', () => {
  it('checks without saving, then adds the developer, project and units', async () => {
    const rows = [
      row(2, 'A-1', { building: 'B1', floor: 0, areaSqm: 120, rooms: 3, bathrooms: 2, finishing: 'SEMI_FINISHED', notes: 'Corner' }),
      row(3, 'A-2', { developer: 'IMPORT dev', status: 'SOLD' }),
      row(4, 'A-3', { developer: null }),
    ];
    const check = await send(rows, false);
    expect(check).toMatchObject({ applied: false, added: 3, updated: 0, newDevelopers: ['Import Dev'], newProjects: [{ name: 'Import Park', developer: 'Import Dev' }], problems: [] });
    expect(await units('Import Park')).toHaveLength(0);
    expect(await send(rows)).toEqual({ ...check, applied: true });
    const now = await units('Import Park');
    expect(now.map((u) => [u.code, u.status])).toEqual([['A-1', 'AVAILABLE'], ['A-2', 'SOLD'], ['A-3', 'AVAILABLE']]);
    expect(now[0]).toMatchObject({ building: 'B1', floor: 0, areaSqm: 120, rooms: 3, bathrooms: 2, finishing: 'SEMI_FINISHED', price: 5_000_000, notes: 'Corner', developerName: 'Import Dev' });
    expect(await send(rows)).toMatchObject({ added: 0, updated: 0, unchanged: 3, newDevelopers: [], newProjects: [] });
  });

  it('updates a unit it knows, keeps what an empty cell leaves out, and leaves other units alone', async () => {
    const r = await send([{ row: 2, project: 'import park', code: 'a-1', price: 5_500_000 }]);
    expect(r).toMatchObject({ added: 0, updated: 1, problems: [] });
    const now = await units('Import Park');
    expect(now).toHaveLength(3);
    expect(now[0]).toMatchObject({ code: 'A-1', price: 5_500_000, building: 'B1', floor: 0, finishing: 'SEMI_FINISHED', notes: 'Corner' });
    expect(now[1].price).toBe(5_000_000);
  });

  it('reports the rows it leaves out and still takes the rest', async () => {
    await send([row(2, 'Z-1', { developer: 'Second Dev', project: 'Shared Name' }), row(3, 'Z-1', { developer: 'Third Dev', project: 'Shared Name' })]);
    const r = await send([
      row(2, 'B-1'),
      row(3, 'b-1'),
      row(4, '', {}),
      row(5, 'B-5', { project: '' }),
      row(6, 'B-6', { developer: '', project: 'Nowhere' }),
      row(7, 'B-7', { developer: '', project: 'Shared Name' }),
      row(8, 'B-8', { propertyType: null }),
      row(9, 'B-9', { price: null }),
      row(10, 'B-10', { floor: 900 }),
      row(11, 'x'.repeat(41)),
    ]);
    expect(r.added).toBe(1);
    expect(r.problems.map((p) => [p.row, p.code])).toEqual([
      [3, 'duplicate'], [4, 'noCode'], [5, 'noProject'], [6, 'noDeveloper'], [7, 'whichDeveloper'], [8, 'noType'], [9, 'noPrice'], [10, 'number'], [11, 'long'],
    ]);
    expect(r.problems[0].value).toBe('2');
  });

  it('never changes the status of a unit a live deal holds', async () => {
    const ops = await as('ops');
    const [u] = await units('A-3');
    const lead = (await ops.post('/api/leads').send({ phone: '01061000001', clientName: 'Import Client', campaignId: await campaign('FACEBOOK') }).expect(201)).body.id;
    for (const [by, to] of [['ops', 'omar'], ['omar', 'mahmoud'], ['mahmoud', 'youssef']]) {
      await (await as(by)).post(`/api/leads/${lead}/assign`).send({ toUserId: seed.users[`${to}@nova.test`] }).expect(201);
    }
    const y = await as('youssef');
    const contractAttachmentIds: string[] = [];
    for (let i = 0; i < 5; i++) {
      contractAttachmentIds.push((await y.post('/api/attachments').attach('file', Buffer.from('%PDF-1.4'), { filename: 'p.pdf', contentType: 'application/pdf' })).body.id);
    }
    await y.post(`/api/leads/${lead}/actions`).send({ action: 'RESERVATION', deal: { propertyId: u.id, value: 5_000_000 }, contractAttachmentIds }).expect(201);
    const r = await send([row(2, 'A-3', { status: 'AVAILABLE', price: 6_000_000 }), row(3, 'A-2', { status: 'AVAILABLE' })]);
    expect(r).toMatchObject({ updated: 2, statusKept: [{ row: 2, unit: 'A-3' }] });
    expect((await units('A-3'))[0]).toMatchObject({ status: 'RESERVED', price: 6_000_000 });
    expect((await units('A-2'))[0].status).toBe('AVAILABLE');
  });

  it('takes a full-size list, and two people sending the same one add it once', async () => {
    const rows = Array.from({ length: 5000 }, (_, i) => row(i + 2, `BIG-${i}`, { project: 'Big Park', notes: 'A note long enough to make the request big' }));
    const [x, y] = await Promise.all([send(rows), send(rows)]);
    expect([x.added, y.added].sort((m, n) => m - n)).toEqual([0, 5000]);
    expect(await send(rows.map((r) => ({ ...r, price: 7_000_000 })))).toMatchObject({ updated: 5000 });
  });

  it('is only for the people who keep the inventory, in their own company', async () => {
    for (const who of ['youssef', 'omar', 'finance']) await (await as(who)).post('/api/inventory/import').send({ rows: [row(2, 'N-1')], apply: true }).expect(403);
    const ceo = await as('ceo');
    await ceo.put('/api/auth/company').send({ companyId: seed.otherCompanyId }).expect(200);
    const r = (await ceo.post('/api/inventory/import').send({ rows: [row(2, 'A-1')], apply: true }).expect(200)).body as UnitImportResult;
    expect(r).toMatchObject({ added: 1, updated: 0, newDevelopers: ['Import Dev'] });
    expect((await units('Import Park')).filter((u) => u.code === 'A-1')).toHaveLength(1);
  });
});

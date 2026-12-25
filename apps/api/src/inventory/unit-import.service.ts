import { ConflictException, ForbiddenException, Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, inArray, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import {
  FINISHINGS,
  INVENTORY_EDITORS,
  PROPERTY_STATUSES,
  PROPERTY_TYPES,
  UNIT_IMPORT_MAX,
  type UnitImportProblem,
  type UnitImportResult,
  type UnitImportRow,
} from '@nova/shared';
import { hasRole } from '../auth/actor';
import type { CompanyActor } from '../auth/decorators';
import { DB } from '../common/tokens';
import type { Db, DbOrTx } from '../database/db';
import { deals, developers, projects, properties } from '../database/schema';

const cell = z.string().transform((v) => v.trim().replace(/\s+/g, ' ')).nullish();
const whole = z.number().int().nullish();
/** Shape only. Limits are checked row by row, so one bad cell is reported for its row and the rest still go in. */
export const unitImportSchema = z.object({
  apply: z.boolean(),
  rows: z
    .array(
      z.object({
        row: z.number().int().min(1),
        developer: cell,
        project: cell,
        code: cell,
        propertyType: z.enum(PROPERTY_TYPES).nullish(),
        building: cell,
        floor: whole,
        areaSqm: whole,
        rooms: whole,
        bathrooms: whole,
        finishing: z.enum(FINISHINGS).nullish(),
        price: whole,
        status: z.enum(PROPERTY_STATUSES).nullish(),
        notes: z.string().trim().nullish(),
      }),
    )
    .min(1)
    .max(UNIT_IMPORT_MAX),
});

/** The same limits as the forms. */
const TEXT = { developer: 120, project: 120, code: 40, building: 40, notes: 1000 } as const;
const RANGE = { floor: [-5, 200], areaSqm: [1, 100_000], rooms: [0, 1000], bathrooms: [0, 1000], price: [1, 100_000_000_000] } as const;
const FIELDS = ['propertyType', 'building', 'floor', 'areaSqm', 'rooms', 'bathrooms', 'finishing', 'price', 'status', 'notes'] as const;
const CHUNK = 500;

type Unit = typeof properties.$inferSelect;
const low = (s: string) => s.toLowerCase();

function limitProblem(r: UnitImportRow): UnitImportProblem | null {
  for (const [k, max] of Object.entries(TEXT) as Array<[keyof typeof TEXT, number]>) {
    const v = r[k];
    if (v && (v.length > max || ((k === 'developer' || k === 'project') && v.length < 2))) return { row: r.row, code: 'long', value: v.slice(0, 60) };
  }
  for (const [k, [min, max]] of Object.entries(RANGE) as Array<[keyof typeof RANGE, readonly [number, number]]>) {
    const v = r[k];
    if (v !== null && v !== undefined && (v < min || v > max)) return { row: r.row, code: 'number', value: String(v) };
  }
  return null;
}

/**
 * Adds a price list to the inventory: new developers, projects and units go in, and a unit already there (same project
 * and code) gets the sheet's values. Units missing from the sheet are left alone, and so is the status of a unit that a
 * live deal holds. With apply false it only says what would happen, from the same plan, so the check and the import agree.
 */
@Injectable()
export class UnitImportService {
  constructor(@Inject(DB) private readonly db: Db) {}

  async run(a: CompanyActor, rows: UnitImportRow[], apply: boolean): Promise<UnitImportResult> {
    if (!hasRole(a, ...INVENTORY_EDITORS)) throw new ForbiddenException('Your role cannot change the inventory');
    if (!apply) return (await this.plan(this.db, a.companyId, rows, false)).result;
    try {
      return await this.db.transaction(async (tx) => {
        // One import at a time per company, so two people sending the same list don't add it twice.
        await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${'unit-import:' + a.companyId}, 0))`);
        const plan = await this.plan(tx, a.companyId, rows, true);
        await this.write(tx, a.companyId, plan);
        return { ...plan.result, applied: true };
      });
    } catch (e) {
      const err = e as { code?: string; cause?: { code?: string } };
      // Someone added one of these by hand between the plan and the insert. Nothing was saved.
      if ((err.cause?.code ?? err.code) === '23505') throw new ConflictException('Someone changed the inventory at the same time. Nothing was imported. Try again');
      throw e;
    }
  }

  private async plan(db: DbOrTx, companyId: string, rows: UnitImportRow[], lock: boolean) {
    const devs = await db.select({ id: developers.id, name: developers.name }).from(developers).where(eq(developers.companyId, companyId));
    const projs = await db.select({ id: projects.id, name: projects.name, developerId: projects.developerId }).from(projects).where(eq(projects.companyId, companyId));
    const devById = new Map(devs.map((d) => [d.id, d.name]));
    // Every project by "developer / project", known ones with their id. New ones are added as the sheet names them.
    const pair = (developer: string, project: string) => JSON.stringify([low(developer), low(project)]);
    const known = new Map(projs.map((p) => [pair(devById.get(p.developerId)!, p.name), p.id]));
    // The developers of each project name, and each developer's name as first written.
    const developersOf = new Map<string, Set<string>>();
    const written = new Map(devs.map((d) => [low(d.name), d.name]));
    const link = (project: string, developer: string) => {
      const set = developersOf.get(low(project)) ?? new Set();
      developersOf.set(low(project), set.add(low(developer)));
      if (!written.has(low(developer))) written.set(low(developer), developer);
    };
    for (const p of projs) link(p.name, devById.get(p.developerId)!);
    for (const r of rows) if (r.project && r.developer) link(r.project, r.developer);

    const problems: UnitImportProblem[] = [];
    const good: Array<{ r: UnitImportRow; key: string; developer: string }> = [];
    const firstRow = new Map<string, number>();
    for (const r of rows) {
      const bad = (code: UnitImportProblem['code'], value = '') => problems.push({ row: r.row, code, value });
      const limit = limitProblem(r);
      if (limit) {
        problems.push(limit);
        continue;
      }
      if (!r.project) { bad('noProject'); continue; }
      if (!r.code) { bad('noCode'); continue; }
      let developer = r.developer;
      if (!developer) {
        const of = [...(developersOf.get(low(r.project)) ?? [])];
        if (of.length !== 1) { bad(of.length ? 'whichDeveloper' : 'noDeveloper', r.project); continue; }
        developer = of[0];
      }
      const key = pair(developer, r.project);
      const unitKey = key + low(r.code);
      const first = firstRow.get(unitKey);
      if (first) { bad('duplicate', String(first)); continue; }
      firstRow.set(unitKey, r.row);
      good.push({ r, key, developer });
    }

    const projectIds = [...new Set(good.map((g) => known.get(g.key)).filter((x): x is string => !!x))];
    const q = db.select().from(properties).where(inArray(properties.projectId, projectIds)).orderBy(asc(properties.id));
    // Locked for an import: a reservation in flight waits, and the live deals read next are the final word.
    const existing: Unit[] = projectIds.length ? await (lock ? q.for('update') : q) : [];
    const unitOf = new Map(existing.map((u) => [u.projectId + low(u.code), u]));
    const held = new Set(
      projectIds.length
        ? (
            await db
              .selectDistinct({ id: deals.propertyId })
              .from(deals)
              .innerJoin(properties, eq(properties.id, deals.propertyId))
              .where(and(eq(deals.companyId, companyId), ne(deals.financeStatus, 'CANCELLED'), inArray(properties.projectId, projectIds)))
          ).map((x) => x.id)
        : [],
    );

    const knownDevs = new Map(devs.map((d) => [low(d.name), d.id]));
    const newDevs = new Map<string, string>();
    const newProjs = new Map<string, { name: string; developer: string }>();
    const adds: typeof good = [];
    const updates: Unit[] = [];
    const statusKept: UnitImportResult['statusKept'] = [];
    let unchanged = 0;
    for (const g of good) {
      const { r } = g;
      const projectId = known.get(g.key);
      const cur = projectId ? unitOf.get(projectId + low(r.code!)) : undefined;
      if (!cur) {
        if (!r.propertyType || !r.price) {
          problems.push({ row: r.row, code: r.propertyType ? 'noPrice' : 'noType', value: r.code! });
          continue;
        }
        adds.push(g);
        if (!projectId) {
          if (!knownDevs.has(low(g.developer)) && !newDevs.has(low(g.developer))) newDevs.set(low(g.developer), written.get(low(g.developer))!);
          if (!newProjs.has(g.key)) newProjs.set(g.key, { name: r.project!, developer: g.developer });
        }
        continue;
      }
      const next = { ...cur };
      for (const f of FIELDS) {
        const v = r[f];
        if (v === null || v === undefined || v === '') continue;
        if (f === 'status' && v !== cur.status && held.has(cur.id)) {
          statusKept.push({ row: r.row, unit: cur.code });
          continue;
        }
        (next as Record<string, unknown>)[f] = v;
      }
      if (FIELDS.some((f) => next[f] !== cur[f])) updates.push(next);
      else unchanged += 1;
    }

    const result: UnitImportResult = {
      applied: false,
      added: adds.length,
      updated: updates.length,
      unchanged,
      newDevelopers: [...newDevs.values()],
      newProjects: [...newProjs.values()].map((p) => ({ name: p.name, developer: written.get(low(p.developer))! })),
      problems: problems.sort((x, y) => x.row - y.row),
      statusKept,
    };
    return { result, adds, updates, known, knownDevs, newDevs, newProjs };
  }

  private async write(tx: DbOrTx, companyId: string, plan: Awaited<ReturnType<UnitImportService['plan']>>) {
    const devIds = new Map(plan.knownDevs);
    for (const part of chunks([...plan.newDevs.values()])) {
      const made = await tx.insert(developers).values(part.map((name) => ({ companyId, name }))).returning({ id: developers.id, name: developers.name });
      for (const d of made) devIds.set(low(d.name), d.id);
    }
    const projIds = new Map(plan.known);
    for (const part of chunks([...plan.newProjs])) {
      const made = await tx
        .insert(projects)
        .values(part.map(([, p]) => ({ companyId, developerId: devIds.get(low(p.developer))!, name: p.name })))
        .returning({ id: projects.id, name: projects.name, developerId: projects.developerId });
      for (const [key, p] of part) projIds.set(key, made.find((m) => m.developerId === devIds.get(low(p.developer)) && low(m.name) === low(p.name))!.id);
    }
    for (const part of chunks(plan.adds)) {
      await tx.insert(properties).values(
        part.map(({ r, key }) => ({
          companyId,
          projectId: projIds.get(key)!,
          code: r.code!,
          propertyType: r.propertyType!,
          building: r.building || null,
          floor: r.floor ?? null,
          areaSqm: r.areaSqm ?? null,
          rooms: r.rooms ?? null,
          bathrooms: r.bathrooms ?? null,
          finishing: r.finishing ?? null,
          price: r.price!,
          status: r.status ?? 'AVAILABLE',
          notes: r.notes || null,
        })),
      );
    }
    for (const part of chunks(plan.updates)) {
      await tx.execute(sql`
        update properties p set property_type = x."propertyType"::property_type, building = x.building, floor = x.floor, area_sqm = x."areaSqm",
          rooms = x.rooms, bathrooms = x.bathrooms, finishing = x.finishing::finishing, price = x.price, status = x.status::property_status,
          notes = x.notes, updated_at = now()
        from jsonb_to_recordset(${JSON.stringify(part)}::jsonb) as x(id uuid, "propertyType" text, building text, floor int, "areaSqm" int,
          rooms int, bathrooms int, finishing text, price bigint, status text, notes text)
        where p.id = x.id and p.company_id = ${companyId}`);
    }
  }
}

function chunks<T>(all: T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < all.length; i += CHUNK) out.push(all.slice(i, i + CHUNK));
  return out;
}

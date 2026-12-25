import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, count, desc, eq, gte, ilike, lte, ne, or, sql, type SQL } from 'drizzle-orm';
import {
  INVENTORY_EDITORS,
  LIVE_DEAL_CONFLICT,
  MATCH_BUDGET_SLACK_PERCENT,
  type UnitMatches,
  type DeveloperInput,
  type DeveloperItem,
  type InventorySummary,
  type ProjectInput,
  type ProjectItem,
  type PropertyInput,
  type PropertyHolderResult,
  type PropertyItem,
  type PropertyStatus,
  type PropertyType,
  type Page,
} from '@nova/shared';
import { DB } from '../common/tokens';
import { keyset, type Key } from '../common/page';
import type { Db } from '../database/db';
import { clients, deals, developers, leads, projects, properties, users } from '../database/schema';
import { hasRole } from '../auth/actor';
import type { CompanyActor } from '../auth/decorators';
import { AccessService } from '../leads/access.service';
import { logEvent } from '../leads/events';
import { OrgService } from '../org/org.service';
import { NotificationsService } from '../notifications/notifications.service';

export interface PropertyFilter {
  developerId?: string;
  projectId?: string;
  status?: PropertyStatus;
  propertyType?: PropertyType;
  q?: string;
  /** Units a salesman may pick for this lead's deal: available ones, plus any this lead has reserved. */
  forLead?: string;
}

/** Postgres unique violation, e.g. a second developer with the same name. */
function isDuplicate(e: unknown) {
  const err = e as { code?: string; cause?: { code?: string } };
  return err?.code === '23505' || err?.cause?.code === '23505';
}

/**
 * The company's stock: developers, their projects, and the properties in each project.
 * Everyone in the company can look; Operations and management keep it up to date.
 */
/** A contains-match pattern; % and _ typed by the user are dropped. */
const likeOf = (q: string) => `%${q.trim().replace(/[%_]/g, '')}%`;
const DEV_KEYS: Key[] = [
  { col: developers.name, dir: 'asc', cast: 'text' },
  { col: developers.id, dir: 'asc', cast: 'uuid' },
];
const PROJECT_KEYS: Key[] = [
  { col: developers.name, dir: 'asc', cast: 'text' },
  { col: projects.name, dir: 'asc', cast: 'text' },
  { col: projects.id, dir: 'asc', cast: 'uuid' },
];
const PROPERTY_KEYS: Key[] = [
  { col: developers.name, dir: 'asc', cast: 'text' },
  { col: projects.name, dir: 'asc', cast: 'text' },
  { col: properties.code, dir: 'asc', cast: 'text' },
  { col: properties.id, dir: 'asc', cast: 'uuid' },
];

const PROPERTY_COLUMNS = {
  id: properties.id,
  projectId: properties.projectId,
  projectName: projects.name,
  developerId: projects.developerId,
  developerName: developers.name,
  code: properties.code,
  propertyType: properties.propertyType,
  building: properties.building,
  floor: properties.floor,
  areaSqm: properties.areaSqm,
  rooms: properties.rooms,
  bathrooms: properties.bathrooms,
  finishing: properties.finishing,
  price: properties.price,
  status: properties.status,
  notes: properties.notes,
  updatedAt: properties.updatedAt,
};

@Injectable()
export class InventoryService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly access: AccessService,
    private readonly org: OrgService,
    private readonly notify: NotificationsService,
  ) {}

  private assertEditor(a: CompanyActor) {
    if (!hasRole(a, ...INVENTORY_EDITORS)) throw new ForbiddenException('Your role cannot change the inventory');
  }

  private async guard<T>(work: () => Promise<T>, what: string): Promise<T> {
    try {
      return await work();
    } catch (e) {
      if (isDuplicate(e)) throw new ConflictException(`${what} already exists`);
      throw e;
    }
  }

  // ---------- summary ----------

  /** The Inventory header: how many developers, projects and units the company has, by status. */
  async summary(a: CompanyActor): Promise<InventorySummary> {
    const [d] = await this.db.select({ n: count() }).from(developers).where(eq(developers.companyId, a.companyId));
    const [p] = await this.db.select({ n: count() }).from(projects).where(eq(projects.companyId, a.companyId));
    const [u] = await this.db
      .select({
        properties: sql<number>`count(*)::int`,
        available: sql<number>`(count(*) filter (where ${properties.status} = 'AVAILABLE'))::int`,
        reserved: sql<number>`(count(*) filter (where ${properties.status} = 'RESERVED'))::int`,
        sold: sql<number>`(count(*) filter (where ${properties.status} = 'SOLD'))::int`,
      })
      .from(properties)
      .innerJoin(projects, eq(projects.id, properties.projectId))
      .where(eq(projects.companyId, a.companyId));
    return { developers: d?.n ?? 0, projects: p?.n ?? 0, properties: u?.properties ?? 0, available: u?.available ?? 0, reserved: u?.reserved ?? 0, sold: u?.sold ?? 0 };
  }

  // ---------- developers ----------

  /** Developers by name, a page at a time; q matches the name. */
  async developers(a: CompanyActor, f: { q?: string; limit?: number; cursor?: string } = {}): Promise<Page<DeveloperItem>> {
    const ks = keyset(DEV_KEYS, f, { c: a.companyId, q: f.q?.trim() });
    const rows = await this.db
      .select({
        ...ks.select,
        id: developers.id,
        name: developers.name,
        notes: developers.notes,
        projects: sql<number>`count(distinct ${projects.id})::int`,
        properties: sql<number>`count(${properties.id})::int`,
        available: sql<number>`count(${properties.id}) filter (where ${properties.status} = 'AVAILABLE')::int`,
        reserved: sql<number>`count(${properties.id}) filter (where ${properties.status} = 'RESERVED')::int`,
        sold: sql<number>`count(${properties.id}) filter (where ${properties.status} = 'SOLD')::int`,
      })
      .from(developers)
      .leftJoin(projects, eq(projects.developerId, developers.id))
      .leftJoin(properties, eq(properties.projectId, projects.id))
      .where(and(eq(developers.companyId, a.companyId), f.q?.trim() ? ilike(developers.name, likeOf(f.q)) : undefined, ks.where))
      .groupBy(developers.id)
      .orderBy(...ks.orderBy)
      .limit(ks.limit);
    return ks.page(rows, (d) => d);
  }

  async createDeveloper(a: CompanyActor, input: DeveloperInput) {
    this.assertEditor(a);
    const [d] = await this.guard(
      () =>
        this.db
          .insert(developers)
          .values({ companyId: a.companyId, name: input.name.trim(), notes: input.notes?.trim() || null })
          .returning(),
      'A developer with this name',
    );
    return d;
  }

  async updateDeveloper(a: CompanyActor, id: string, input: Partial<DeveloperInput>) {
    this.assertEditor(a);
    const [d] = await this.guard(
      () =>
        this.db
          .update(developers)
          .set({
            ...(input.name !== undefined && { name: input.name.trim() }),
            ...(input.notes !== undefined && { notes: input.notes?.trim() || null }),
          })
          .where(and(eq(developers.id, id), eq(developers.companyId, a.companyId)))
          .returning(),
      'A developer with this name',
    );
    if (!d) throw new NotFoundException('Developer not found');
    return d;
  }

  async deleteDeveloper(a: CompanyActor, id: string) {
    this.assertEditor(a);
    const [{ n }] = await this.db.select({ n: count() }).from(projects).where(and(eq(projects.developerId, id), eq(projects.companyId, a.companyId)));
    if (n > 0) throw new ConflictException('Remove the developer’s projects first');
    const [d] = await this.db
      .delete(developers)
      .where(and(eq(developers.id, id), eq(developers.companyId, a.companyId)))
      .returning({ id: developers.id });
    if (!d) throw new NotFoundException('Developer not found');
    return { ok: true };
  }

  // ---------- projects ----------

  /** Projects by developer then name, a page at a time; q matches the project or developer name. */
  async projects(
    a: CompanyActor,
    f: { developerId?: string; id?: string; q?: string; limit?: number; cursor?: string } = {},
  ): Promise<Page<ProjectItem>> {
    const ks = keyset(PROJECT_KEYS, f, { c: a.companyId, d: f.developerId, id: f.id, q: f.q?.trim() });
    const where: (SQL | undefined)[] = [eq(projects.companyId, a.companyId)];
    if (f.developerId) where.push(eq(projects.developerId, f.developerId));
    if (f.id) where.push(eq(projects.id, f.id));
    if (f.q?.trim()) where.push(or(ilike(projects.name, likeOf(f.q)), ilike(developers.name, likeOf(f.q))));
    where.push(ks.where);
    const rows = await this.db
      .select({
        ...ks.select,
        id: projects.id,
        developerId: projects.developerId,
        developerName: developers.name,
        name: projects.name,
        location: projects.location,
        deliveryYear: projects.deliveryYear,
        notes: projects.notes,
        properties: sql<number>`count(${properties.id})::int`,
        available: sql<number>`count(${properties.id}) filter (where ${properties.status} = 'AVAILABLE')::int`,
        priceFrom: sql<number | null>`(min(${properties.price}) filter (where ${properties.status} = 'AVAILABLE'))::bigint`.mapWith(
          (v) => (v === null ? null : Number(v)),
        ),
      })
      .from(projects)
      .innerJoin(developers, eq(developers.id, projects.developerId))
      .leftJoin(properties, eq(properties.projectId, projects.id))
      .where(and(...where))
      .groupBy(projects.id, developers.name)
      .orderBy(...ks.orderBy)
      .limit(ks.limit);
    return ks.page(rows, (p) => p);
  }

  private async ownDeveloper(a: CompanyActor, id: string) {
    const [d] = await this.db.select().from(developers).where(and(eq(developers.id, id), eq(developers.companyId, a.companyId)));
    if (!d) throw new BadRequestException('Pick a developer from this company');
    return d;
  }

  async createProject(a: CompanyActor, input: ProjectInput) {
    this.assertEditor(a);
    await this.ownDeveloper(a, input.developerId);
    const [p] = await this.guard(
      () =>
        this.db
          .insert(projects)
          .values({
            companyId: a.companyId,
            developerId: input.developerId,
            name: input.name.trim(),
            location: input.location?.trim() || null,
            deliveryYear: input.deliveryYear ?? null,
            notes: input.notes?.trim() || null,
          })
          .returning(),
      'A project with this name for this developer',
    );
    return p;
  }

  async updateProject(a: CompanyActor, id: string, input: Partial<ProjectInput>) {
    this.assertEditor(a);
    if (input.developerId) await this.ownDeveloper(a, input.developerId);
    const [p] = await this.guard(
      () =>
        this.db
          .update(projects)
          .set({
            ...(input.developerId !== undefined && { developerId: input.developerId }),
            ...(input.name !== undefined && { name: input.name.trim() }),
            ...(input.location !== undefined && { location: input.location?.trim() || null }),
            ...(input.deliveryYear !== undefined && { deliveryYear: input.deliveryYear }),
            ...(input.notes !== undefined && { notes: input.notes?.trim() || null }),
          })
          .where(and(eq(projects.id, id), eq(projects.companyId, a.companyId)))
          .returning(),
      'A project with this name for this developer',
    );
    if (!p) throw new NotFoundException('Project not found');
    return p;
  }

  async deleteProject(a: CompanyActor, id: string) {
    this.assertEditor(a);
    const [{ n }] = await this.db.select({ n: count() }).from(properties).where(and(eq(properties.projectId, id), eq(properties.companyId, a.companyId)));
    if (n > 0) throw new ConflictException('Remove the project’s properties first');
    const [p] = await this.db
      .delete(projects)
      .where(and(eq(projects.id, id), eq(projects.companyId, a.companyId)))
      .returning({ id: projects.id });
    if (!p) throw new NotFoundException('Project not found');
    return { ok: true };
  }

  // ---------- properties ----------

  /** Units by developer, project and code, a page at a time. */
  async properties(a: CompanyActor, f: PropertyFilter & { limit?: number; cursor?: string }): Promise<Page<PropertyItem>> {
    const { limit, cursor, ...filters } = f;
    const ks = keyset(PROPERTY_KEYS, { limit, cursor }, { ...filters, c: a.companyId });
    const where = this.propertyWhere(a, f);
    if (ks.where) where.push(ks.where);
    const rows = await this.db
      .select({
        ...ks.select,
        ...PROPERTY_COLUMNS,
      })
      .from(properties)
      .innerJoin(projects, eq(projects.id, properties.projectId))
      .innerJoin(developers, eq(developers.id, projects.developerId))
      .where(and(...where))
      .orderBy(...ks.orderBy)
      .limit(ks.limit);
    return ks.page(rows, (r) => ({ ...r, updatedAt: r.updatedAt.toISOString() }));
  }

  /** How many units match these filters, for "Showing 100 of 840" in the deal unit picker. */
  async propertiesCount(a: CompanyActor, f: PropertyFilter): Promise<{ total: number }> {
    const [r] = await this.db
      .select({ n: count() })
      .from(properties)
      .innerJoin(projects, eq(projects.id, properties.projectId))
      .innerJoin(developers, eq(developers.id, projects.developerId))
      .where(and(...this.propertyWhere(a, f)));
    return { total: r?.n ?? 0 };
  }

  private propertyWhere(a: CompanyActor, f: PropertyFilter): SQL[] {
    const where: SQL[] = [eq(properties.companyId, a.companyId)];
    if (f.projectId) where.push(eq(properties.projectId, f.projectId));
    if (f.developerId) where.push(eq(projects.developerId, f.developerId));
    if (f.status) where.push(eq(properties.status, f.status));
    if (f.forLead) {
      where.push(
        or(
          eq(properties.status, 'AVAILABLE'),
          and(
            eq(properties.status, 'RESERVED'),
            sql`exists (select 1 from ${deals} where ${deals.propertyId} = ${properties.id} and ${deals.leadId} = ${f.forLead}
              and ${deals.kind} = 'RESERVATION' and ${deals.financeStatus} <> 'CANCELLED')`,
          ),
        )!,
        // Not a unit another client's open deal still holds (released by hand, waiting on Finance).
        sql`not exists (select 1 from ${deals} where ${deals.propertyId} = ${properties.id} and ${deals.leadId} <> ${f.forLead}
          and ${deals.financeStatus} <> 'CANCELLED')`,
      );
    }
    if (f.propertyType) where.push(eq(properties.propertyType, f.propertyType));
    if (f.q?.trim()) {
      const like = likeOf(f.q);
      where.push(or(ilike(properties.code, like), ilike(projects.name, like), ilike(developers.name, like), ilike(properties.building, like))!);
    }
    return where;
  }

  /**
   * Units a client could buy: on sale, held by nobody, of the type asked for, near the budget and within a room of the
   * number asked for. The project they asked about comes first, then its developer, then what fits best.
   */
  async matches(a: CompanyActor, leadId: string, limit = 6): Promise<UnitMatches> {
    const [lead] = await this.db.select().from(leads).where(and(eq(leads.id, leadId), eq(leads.companyId, a.companyId)));
    if (!lead || !this.access.canSeeLead(a, lead)) throw new NotFoundException('Lead not found');
    const same = (col: typeof projects.name | typeof developers.name, typed: string | null) => (typed?.trim() ? sql<boolean>`lower(trim(${col})) = lower(${typed.trim()})` : sql<boolean>`false::boolean`);
    const inProject = same(projects.name, lead.project);
    const byDeveloper = same(developers.name, lead.developer);
    const { budgetMin: min, budgetMax: max, rooms } = lead;
    const wishes = lead.propertyType || rooms !== null || min || max;
    if (!wishes && !lead.project?.trim() && !lead.developer?.trim()) return { items: [], total: 0, noDetails: true };
    const slack = MATCH_BUDGET_SLACK_PERCENT / 100;
    const where = and(
      eq(properties.companyId, a.companyId),
      eq(properties.status, 'AVAILABLE'),
      // Not a unit an open deal still holds (released by hand, waiting on Finance).
      sql`not exists (select 1 from ${deals} where ${deals.propertyId} = ${properties.id} and ${deals.financeStatus} <> 'CANCELLED')`,
      lead.propertyType ? eq(properties.propertyType, lead.propertyType) : undefined,
      min ? gte(properties.price, Math.floor(min * (1 - slack))) : undefined,
      max ? lte(properties.price, Math.ceil(max * (1 + slack))) : undefined,
      rooms !== null ? sql`(${properties.rooms} is null or abs(${properties.rooms} - ${rooms}) <= 1)` : undefined,
      // Only a name to go by: then it has to be that project, or that developer.
      wishes ? undefined : or(inProject, byDeveloper),
    );
    const outside = sql`(case when ${properties.price} < ${min ?? 0} or ${properties.price} > ${max ?? Number.MAX_SAFE_INTEGER} then 1 else 0 end)`;
    const roomsOff = rooms !== null ? sql`coalesce(abs(${properties.rooms} - ${rooms}), 2)` : sql`0::int`;
    const rows = await this.db
      .select({ ...PROPERTY_COLUMNS, sameProject: inProject, sameDeveloper: byDeveloper, total: sql<number>`(count(*) over ())::int` })
      .from(properties)
      .innerJoin(projects, eq(projects.id, properties.projectId))
      .innerJoin(developers, eq(developers.id, projects.developerId))
      .where(where)
      .orderBy(sql`${inProject} desc`, sql`${byDeveloper} desc`, outside, roomsOff, asc(properties.price), asc(properties.id))
      .limit(limit);
    return {
      items: rows.map(({ total: _, ...r }) => ({
        ...r,
        updatedAt: r.updatedAt.toISOString(),
        sameRooms: rooms === null || r.rooms === null ? null : r.rooms === rooms,
        budget: !min && !max ? null : min && r.price < min ? 'UNDER' : max && r.price > max ? 'OVER' : 'IN',
      })),
      total: rows[0]?.total ?? 0,
      noDetails: false,
    };
  }

  private async ownProject(a: CompanyActor, id: string) {
    const [p] = await this.db.select().from(projects).where(and(eq(projects.id, id), eq(projects.companyId, a.companyId)));
    if (!p) throw new BadRequestException('Pick a project from this company');
    return p;
  }

  private values(input: Partial<PropertyInput>) {
    return {
      ...(input.projectId !== undefined && { projectId: input.projectId }),
      ...(input.code !== undefined && { code: input.code.trim() }),
      ...(input.propertyType !== undefined && { propertyType: input.propertyType }),
      ...(input.building !== undefined && { building: input.building?.trim() || null }),
      ...(input.floor !== undefined && { floor: input.floor }),
      ...(input.areaSqm !== undefined && { areaSqm: input.areaSqm }),
      ...(input.rooms !== undefined && { rooms: input.rooms }),
      ...(input.bathrooms !== undefined && { bathrooms: input.bathrooms }),
      ...(input.finishing !== undefined && { finishing: input.finishing }),
      ...(input.price !== undefined && { price: Math.round(input.price) }),
      ...(input.status !== undefined && { status: input.status }),
      ...(input.notes !== undefined && { notes: input.notes?.trim() || null }),
    };
  }

  async createProperty(a: CompanyActor, input: PropertyInput) {
    this.assertEditor(a);
    await this.ownProject(a, input.projectId);
    const [p] = await this.guard(
      () =>
        this.db
          .insert(properties)
          .values({ companyId: a.companyId, ...this.values(input) } as typeof properties.$inferInsert)
          .returning(),
      'A property with this code in this project',
    );
    return p;
  }

  /**
   * A unit a live deal holds keeps its status unless the editor says to release it (releaseLiveDeal). Otherwise
   * it could go back on sale while the deal still stands and be sold twice. A release is written to the lead's history.
   */
  async updateProperty(
    a: CompanyActor,
    id: string,
    input: Partial<PropertyInput>,
    opts: { releaseLiveDeal?: boolean; releaseReason?: string } = {},
  ) {
    this.assertEditor(a);
    if (input.projectId) await this.ownProject(a, input.projectId);
    const released: Array<{ dealId: string; leadId: string; kind: string; client: string; salesmanId: string; teamLeaderId: string | null }> = [];
    let code = '';
    const p = await this.guard(
      () =>
        this.db.transaction(async (tx) => {
          // Lock the unit: a reservation in flight waits for this to finish, and sees the new status.
          const [cur] = await tx
            .select()
            .from(properties)
            .where(and(eq(properties.id, id), eq(properties.companyId, a.companyId)))
            .for('update');
          if (!cur) throw new NotFoundException('Property not found');
          code = cur.code;
          if (input.status && input.status !== cur.status) {
            const live = await tx
              .select({ dealId: deals.id, leadId: deals.leadId, kind: deals.kind, client: clients.name, salesmanId: deals.salesmanId, teamLeaderId: leads.teamLeaderId })
              .from(deals)
              .innerJoin(clients, eq(clients.id, deals.clientId))
              .innerJoin(leads, eq(leads.id, deals.leadId))
              .where(and(eq(deals.propertyId, id), eq(deals.companyId, a.companyId), ne(deals.financeStatus, 'CANCELLED')));
            if (live.length && !opts.releaseLiveDeal) {
              throw new ConflictException({
                code: LIVE_DEAL_CONFLICT,
                message: `A live deal holds ${cur.code}. Ask Finance to cancel the deal, or confirm that you are releasing the unit`,
              });
            }
            if (live.length && !opts.releaseReason?.trim()) throw new BadRequestException('Say why the unit is being released');
            for (const d of live) {
              await logEvent(tx, {
                companyId: a.companyId,
                leadId: d.leadId,
                type: 'UNIT_RELEASED',
                actorUserId: a.userId,
                data: { dealId: d.dealId, kind: d.kind, propertyId: id, code: cur.code, from: cur.status, to: input.status, reason: opts.releaseReason!.trim() },
              });
            }
            released.push(...live);
          }
          const [row] = await tx
            .update(properties)
            .set({ ...this.values(input), updatedAt: new Date() })
            .where(eq(properties.id, id))
            .returning();
          return row;
        }),
      'A property with this code in this project',
    );
    // After the commit: Finance, the deal's salesman and their team leader learn the deal now points at a unit back on sale.
    if (released.length) {
      const finance = (await this.org.membersByRole(a.companyId, ['FINANCE'])).map((f) => f.userId);
      const reason = opts.releaseReason!.trim().replace(/[.!?؟]+$/u, '');
      for (const d of released) {
        // One sale, one alert: a done deal speaks for the reservation behind it.
        if (d.kind === 'RESERVATION' && released.some((x) => x.kind === 'DONE_DEAL' && x.leadId === d.leadId)) continue;
        await this.notify.send([...finance, d.salesmanId, d.teamLeaderId].filter((x): x is string => !!x), {
          companyId: a.companyId,
          type: 'UNIT_RELEASED',
          title: `Unit ${code} released by ${a.name}`,
          body: `${reason}. The deal for ${d.client} is still live and needs Finance to cancel it.`,
          leadId: d.leadId,
          data: { client: d.client, code, by: a.name, reason, dealId: d.dealId, kind: d.kind },
        });
      }
    }
    return p;
  }

  /**
   * Who holds a reserved or sold unit: its live deal, client and salesman. Each viewer sees only deals they could
   * already see in Deals, so a salesman never learns which colleague or client holds a unit that isn't theirs.
   */
  async holder(a: CompanyActor, id: string): Promise<PropertyHolderResult> {
    const [p] = await this.db
      .select({ id: properties.id })
      .from(properties)
      .where(and(eq(properties.id, id), eq(properties.companyId, a.companyId)));
    if (!p) throw new NotFoundException('Property not found');
    // A done deal outranks the reservation it grew from; then the newest wins.
    const live = await this.db
      .select({ d: deals, clientName: clients.name, salesmanName: users.name, lead: leads })
      .from(deals)
      .innerJoin(clients, eq(clients.id, deals.clientId))
      .innerJoin(users, eq(users.id, deals.salesmanId))
      .innerJoin(leads, eq(leads.id, deals.leadId))
      .where(and(eq(deals.propertyId, id), eq(deals.companyId, a.companyId), ne(deals.financeStatus, 'CANCELLED')))
      .orderBy(sql`case when ${deals.kind} = 'DONE_DEAL' then 0 else 1 end`, desc(deals.createdAt));
    const seen = live.find((r) => this.access.canSeeDeal(a, r.d));
    if (!seen) return { holder: null, elsewhere: live.length > 0 && !this.isOnlySalesman(a), otherLiveDeals: 0 };
    const { d } = seen;
    return {
      holder: {
        dealId: d.id,
        kind: d.kind,
        value: d.value,
        financeStatus: d.financeStatus,
        createdAt: d.createdAt.toISOString(),
        expiresOn: d.kind === 'RESERVATION' ? d.expiresOn : null,
        leadId: d.leadId,
        canOpenLead: this.access.canSeeLead(a, seen.lead),
        clientName: seen.clientName,
        salesmanName: seen.salesmanName,
      },
      elsewhere: false,
      // The reservation behind a done deal is the same sale, not another deal.
      otherLiveDeals: live.filter((r) => r !== seen && this.access.canSeeDeal(a, r.d) && !(d.kind === 'DONE_DEAL' && r.d.leadId === d.leadId && r.d.kind === 'RESERVATION')).length,
    };
  }

  /** Someone whose only role here is salesman: they don't even learn that another team holds a unit. */
  private isOnlySalesman(a: CompanyActor) {
    return !a.groupRole && a.memberships.every((m) => m.role === 'SALESMAN');
  }

  async deleteProperty(a: CompanyActor, id: string) {
    this.assertEditor(a);
    const [{ n }] = await this.db
      .select({ n: count() })
      .from(deals)
      .where(and(eq(deals.propertyId, id), eq(deals.companyId, a.companyId)));
    if (n > 0) throw new ConflictException('This unit has deals on it, so it stays. Change its status instead');
    const [p] = await this.db
      .delete(properties)
      .where(and(eq(properties.id, id), eq(properties.companyId, a.companyId)))
      .returning({ id: properties.id });
    if (!p) throw new NotFoundException('Property not found');
    return { ok: true };
  }
}


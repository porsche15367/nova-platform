import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, desc, eq, ilike, inArray, isNotNull, ne, sql, type SQL } from 'drizzle-orm';
import {
  LOST_REASONS,
  type CampaignCounts,
  type CampaignInput,
  type CampaignInsights,
  type CampaignItem,
  type CampaignOption,
  type CampaignStats,
  type CampaignStatus,
  type LeadSource,
  type Page,
} from '@nova/shared';
import { DB } from '../common/tokens';
import { keyset, STRUCTURE_MAX, warnIfCapped, type Key } from '../common/page';
import { addDays, businessDay } from '../common/time';
import { env } from '../config/env';
import type { Db, DbOrTx, Tx } from '../database/db';
import { campaigns, deals, leadActions, leads, projects } from '../database/schema';
import type { CompanyActor } from '../auth/decorators';

type CampaignRow = typeof campaigns.$inferSelect;

const KEYS: Key[] = [
  { col: campaigns.createdAt, dir: 'desc', cast: 'timestamptz' },
  { col: campaigns.id, dir: 'desc', cast: 'uuid' },
];
/** How many names a picker gets at once; typing narrows the rest. */
const OPTIONS_MAX = 50;
/** The longest period the charts cover in one go. */
const MAX_DAYS = 731;

const OPTION = { id: campaigns.id, name: campaigns.name, channel: campaigns.channel, status: campaigns.status };
const like = (q: string) => ilike(campaigns.name, `%${q.trim().replace(/[%_\\]/g, '')}%`);
const dayStart = (day: string) => sql`(${day}::timestamp at time zone ${env().BUSINESS_TZ})`;

@Injectable()
export class CampaignsService {
  constructor(@Inject(DB) private readonly db: Db) {}

  // ---------- the records ----------

  async list(a: CompanyActor, f: { q?: string; status?: CampaignStatus; limit?: number; cursor?: string }): Promise<Page<CampaignItem>> {
    const ks = keyset(KEYS, f, { c: a.companyId, q: f.q?.trim(), status: f.status });
    const rows = await this.db
      .select({ ...ks.select, c: campaigns, projectName: projects.name })
      .from(campaigns)
      .leftJoin(projects, eq(projects.id, campaigns.projectId))
      .where(
        and(
          eq(campaigns.companyId, a.companyId),
          f.status ? eq(campaigns.status, f.status) : undefined,
          f.q?.trim() ? like(f.q) : undefined,
          ks.where,
        ),
      )
      .orderBy(...ks.orderBy)
      .limit(ks.limit);
    const page = ks.page(rows, (r) => r);
    const counts = await this.leadCounts(page.items.map((r) => r.c.id));
    return { items: page.items.map((r) => toItem(r.c, r.projectName, counts.get(r.c.id) ?? 0)), nextCursor: page.nextCursor };
  }

  options(a: CompanyActor, f: { q?: string; status?: CampaignStatus; id?: string }): Promise<CampaignOption[]> {
    return this.db
      .select(OPTION)
      .from(campaigns)
      .where(
        and(
          eq(campaigns.companyId, a.companyId),
          f.id ? eq(campaigns.id, f.id) : undefined,
          f.status ? eq(campaigns.status, f.status) : undefined,
          f.q?.trim() ? like(f.q) : undefined,
        ),
      )
      .orderBy(desc(campaigns.createdAt), desc(campaigns.id))
      .limit(OPTIONS_MAX);
  }

  async create(a: CompanyActor, input: CampaignInput): Promise<CampaignItem> {
    checkDates(input.startsOn, input.endsOn ?? null);
    const project = await this.ownProject(this.db, a, input.projectId ?? null);
    const [c] = await uniqueName(() =>
      this.db
        .insert(campaigns)
        .values({
          companyId: a.companyId,
          name: input.name,
          channel: input.channel,
          projectId: project?.id ?? null,
          startsOn: input.startsOn,
          endsOn: input.endsOn ?? null,
          budget: input.budget ?? null,
          notes: input.notes || null,
          status: input.status ?? 'ACTIVE',
          createdBy: a.userId,
        })
        .returning(),
    );
    return toItem(c, project?.name ?? null, 0);
  }

  /** A new channel also becomes the source of the campaign's leads, so the two never disagree. */
  async update(a: CompanyActor, id: string, input: Partial<CampaignInput>): Promise<CampaignItem> {
    return this.db.transaction(async (tx) => {
      const was = await this.lock(tx, a, id);
      checkDates(input.startsOn ?? was.startsOn, input.endsOn === undefined ? was.endsOn : input.endsOn);
      const project = await this.ownProject(tx, a, input.projectId === undefined ? was.projectId : input.projectId);
      const [c] = await uniqueName(() =>
        tx
          .update(campaigns)
          .set({
            ...(input.name !== undefined && { name: input.name }),
            ...(input.channel !== undefined && { channel: input.channel }),
            ...(input.startsOn !== undefined && { startsOn: input.startsOn }),
            ...(input.endsOn !== undefined && { endsOn: input.endsOn }),
            ...(input.budget !== undefined && { budget: input.budget }),
            ...(input.notes !== undefined && { notes: input.notes || null }),
            ...(input.status !== undefined && { status: input.status }),
            projectId: project?.id ?? null,
            updatedAt: new Date(),
          })
          .where(eq(campaigns.id, id))
          .returning(),
      );
      if (c.channel !== was.channel) await tx.update(leads).set({ source: c.channel }).where(eq(leads.campaignId, id));
      return toItem(c, project?.name ?? null, (await this.leadCounts([id], tx)).get(id) ?? 0);
    });
  }

  /** Only a campaign no lead came from can go. The others are closed, so the history and the charts stay whole. */
  async remove(a: CompanyActor, id: string) {
    await this.db.transaction(async (tx) => {
      await this.lock(tx, a, id);
      const [used] = await tx.select({ id: leads.id }).from(leads).where(eq(leads.campaignId, id)).limit(1);
      if (used) throw new ConflictException({ code: 'CAMPAIGN_HAS_LEADS', message: 'This campaign has leads, so it can only be closed' });
      await tx.delete(campaigns).where(eq(campaigns.id, id));
    });
    return { ok: true };
  }

  // ---------- picking one for a lead ----------

  /**
   * The active campaign a lead names, by id or (from an import) by name. Held until the lead is saved,
   * so it can't be closed, deleted or given another channel in between.
   */
  async forLead(tx: Tx, companyId: string, pick: { id?: string | null; name?: string | null }): Promise<CampaignRow | null> {
    const name = pick.name?.trim().replace(/\s+/g, ' ');
    if (!pick.id && !name) return null;
    const [c] = await tx
      .select()
      .from(campaigns)
      .where(and(eq(campaigns.companyId, companyId), pick.id ? eq(campaigns.id, pick.id) : sql`lower(${campaigns.name}) = lower(${name})`))
      .for('share');
    if (!c) throw new BadRequestException({ code: 'CAMPAIGN_NOT_FOUND', message: name ? `campaign '${name}' not found` : 'Pick a campaign from the list' });
    if (c.status !== 'ACTIVE') throw new BadRequestException({ code: 'CAMPAIGN_CLOSED', message: `campaign '${c.name}' is closed` });
    return c;
  }

  async nameOf(tx: DbOrTx, id: string): Promise<string | null> {
    const [c] = await tx.select({ name: campaigns.name }).from(campaigns).where(eq(campaigns.id, id));
    return c?.name ?? null;
  }

  // ---------- charts ----------

  /**
   * What the leads created in a period went on to do, by campaign and by channel. Every number follows the lead
   * (cohort), so a deal counts for the campaign that brought its client in, whenever it was signed.
   */
  async insights(a: CompanyActor, f: { from?: string; to?: string; channel?: LeadSource; projectId?: string }): Promise<CampaignInsights> {
    const to = f.to ?? businessDay();
    const from = f.from ?? to.slice(0, 8) + '01';
    if (from > to) throw new BadRequestException('The first day is after the last day');
    if (addDays(from, MAX_DAYS) < to) throw new BadRequestException('Pick a period of two years or less');

    // Cold calls that came from no campaign have nothing to do with marketing.
    const cohort = and(
      eq(leads.companyId, a.companyId),
      sql`${leads.createdAt} >= ${dayStart(from)}`,
      sql`${leads.createdAt} < ${dayStart(addDays(to, 1))}`,
      sql`(${leads.campaignId} is not null or ${leads.kind} = 'FRESH')`,
      f.channel ? eq(leads.source, f.channel) : undefined,
      f.projectId ? sql`${leads.campaignId} in (select ${campaigns.id} from ${campaigns} where ${campaigns.projectId} = ${f.projectId})` : undefined,
    );
    const groups = await this.outcomes(cohort);

    const ids = [...new Set(groups.map((g) => g.campaignId).filter((x): x is string => !!x))];
    const [named, spent, projectRows] = await Promise.all([
      ids.length ? this.db.select({ ...OPTION, budget: campaigns.budget }).from(campaigns).where(inArray(campaigns.id, ids)) : [],
      this.everResult(ids),
      this.db
        .selectDistinct({ id: projects.id, name: projects.name })
        .from(campaigns)
        .innerJoin(projects, eq(projects.id, campaigns.projectId))
        .where(eq(campaigns.companyId, a.companyId))
        .orderBy(asc(projects.name))
        .limit(STRUCTURE_MAX),
    ]);
    const byId = new Map(named.map((n) => [n.id, n]));

    const rows: CampaignStats[] = warnIfCapped(
      merge(groups, (g) => g.campaignId ?? '').map(([key, counts]) => {
        const c = byId.get(key);
        const ever = spent.get(key);
        const per = (n?: number) => (c?.budget && n ? Math.round(c.budget / n) : null);
        return {
          campaign: c ? { id: c.id, name: c.name, channel: c.channel, status: c.status } : null,
          budget: c?.budget ?? null,
          costPerLead: per(ever?.leads),
          costPerDeal: per(ever?.deals),
          ...counts,
        };
      }),
      'campaign insights',
    ).sort((x, y) => Number(!x.campaign) - Number(!y.campaign) || y.leads - x.leads || (x.campaign?.name ?? '').localeCompare(y.campaign?.name ?? ''));

    return {
      from,
      to,
      totals: merge(groups, () => 'all')[0]?.[1] ?? emptyCounts(),
      campaigns: rows,
      channels: merge(groups, (g) => g.source)
        .map(([channel, c]) => ({ channel: channel as LeadSource, ...c }))
        .sort((x, y) => y.leads - x.leads),
      projects: projectRows,
    };
  }

  /** Each company's best campaign since a day, by done deals then their value. For the CEO's Group page. */
  async best(companyIds: string[], from: string): Promise<Map<string, { id: string; name: string; doneDeals: number }>> {
    if (!companyIds.length) return new Map();
    const rows = await this.db
      .selectDistinctOn([campaigns.companyId], {
        companyId: campaigns.companyId,
        id: campaigns.id,
        name: campaigns.name,
        doneDeals: sql<number>`count(distinct ${leads.id})::int`,
      })
      .from(campaigns)
      .innerJoin(leads, and(eq(leads.campaignId, campaigns.id), sql`${leads.createdAt} >= ${dayStart(from)}`))
      .innerJoin(deals, and(eq(deals.leadId, leads.id), eq(deals.kind, 'DONE_DEAL'), ne(deals.financeStatus, 'CANCELLED')))
      .where(inArray(campaigns.companyId, companyIds))
      .groupBy(campaigns.companyId, campaigns.id, campaigns.name)
      .orderBy(asc(campaigns.companyId), desc(sql`count(distinct ${leads.id})`), desc(sql`sum(${deals.value})`), asc(campaigns.name));
    return new Map(rows.map((r) => [r.companyId, { id: r.id, name: r.name, doneDeals: r.doneDeals }]));
  }

  // ---------- internals ----------

  /** One grouped query over the cohort: actions and deals are first folded to one row per lead, so nothing counts twice. */
  private async outcomes(cohort: SQL | undefined): Promise<Group[]> {
    const l = this.db.$with('l').as(
      this.db
        .select({ id: leads.id, campaignId: leads.campaignId, source: leads.source, createdAt: leads.createdAt, status: leads.status, lostReason: leads.lostReason })
        .from(leads)
        .where(cohort),
    );
    const act = this.db.$with('act').as(
      this.db
        .select({
          leadId: leadActions.leadId,
          first: sql<Date>`min(${leadActions.createdAt})`.as('first_at'),
          interested: sql<boolean>`bool_or(${leadActions.action} in ('INTERESTED','MEETING','RESERVATION','DONE_DEAL'))`.as('interested'),
          meeting: sql<boolean>`bool_or(${leadActions.action} = 'MEETING')`.as('meeting'),
        })
        .from(leadActions)
        .innerJoin(l, eq(l.id, leadActions.leadId))
        .groupBy(leadActions.leadId),
    );
    const sold = this.db.$with('sold').as(
      this.db
        .select({
          leadId: deals.leadId,
          reserved: sql<boolean>`bool_or(${deals.kind} = 'RESERVATION')`.as('reserved'),
          done: sql<boolean>`bool_or(${deals.kind} = 'DONE_DEAL')`.as('done'),
          value: sql<number>`coalesce(sum(${deals.value}) filter (where ${deals.kind} = 'DONE_DEAL'), 0)`.as('value'),
        })
        .from(deals)
        .innerJoin(l, eq(l.id, deals.leadId))
        .where(ne(deals.financeStatus, 'CANCELLED'))
        .groupBy(deals.leadId),
    );
    const n = (cond: SQL) => sql<number>`(count(*) filter (where ${cond}))::int`;
    const rows = await this.db
      .with(l, act, sold)
      .select({
        campaignId: l.campaignId,
        source: l.source,
        leads: sql<number>`count(*)::int`,
        interested: n(sql`${act.interested}`),
        meetings: n(sql`${act.meeting}`),
        reservations: n(sql`${sold.reserved}`),
        doneDeals: n(sql`${sold.done}`),
        dealValue: sql<string>`coalesce(sum(${sold.value}), 0)`,
        answered: sql<number>`count(${act.first})::int`,
        answerSeconds: sql<string>`coalesce(sum(extract(epoch from ${act.first} - ${l.createdAt})), 0)`,
        lost: sql<Array<string | null>>`coalesce(array_agg(${l.lostReason}::text) filter (where ${l.status} = 'NOT_INTERESTED' and ${l.lostReason} is not null), '{}')`,
      })
      .from(l)
      .leftJoin(act, eq(act.leadId, l.id))
      .leftJoin(sold, eq(sold.leadId, l.id))
      .groupBy(l.campaignId, l.source);
    return rows.map((r) => ({ ...r, dealValue: Number(r.dealValue), answerSeconds: Number(r.answerSeconds) }));
  }

  /** All leads and done deals a campaign ever brought, for its cost per lead and per deal. */
  private async everResult(ids: string[]) {
    if (!ids.length) return new Map<string, { leads: number; deals: number }>();
    const rows = await this.db
      .select({
        id: leads.campaignId,
        leads: sql<number>`count(distinct ${leads.id})::int`,
        deals: sql<number>`count(distinct ${deals.leadId})::int`,
      })
      .from(leads)
      .leftJoin(deals, and(eq(deals.leadId, leads.id), eq(deals.kind, 'DONE_DEAL'), ne(deals.financeStatus, 'CANCELLED')))
      .where(inArray(leads.campaignId, ids))
      .groupBy(leads.campaignId);
    return new Map(rows.map((r) => [r.id!, { leads: r.leads, deals: r.deals }]));
  }

  private async leadCounts(ids: string[], db: DbOrTx = this.db) {
    if (!ids.length) return new Map<string, number>();
    const rows = await db
      .select({ id: leads.campaignId, n: sql<number>`count(*)::int` })
      .from(leads)
      .where(and(isNotNull(leads.campaignId), inArray(leads.campaignId, ids)))
      .groupBy(leads.campaignId);
    return new Map(rows.map((r) => [r.id!, r.n]));
  }

  private async lock(tx: Tx, a: CompanyActor, id: string): Promise<CampaignRow> {
    const [c] = await tx
      .select()
      .from(campaigns)
      .where(and(eq(campaigns.id, id), eq(campaigns.companyId, a.companyId)))
      .for('update');
    if (!c) throw new NotFoundException('Campaign not found');
    return c;
  }

  private async ownProject(db: DbOrTx, a: CompanyActor, id: string | null) {
    if (!id) return null;
    const [p] = await db
      .select({ id: projects.id, name: projects.name })
      .from(projects)
      .where(and(eq(projects.id, id), eq(projects.companyId, a.companyId)));
    if (!p) throw new BadRequestException('Pick a project from Inventory');
    return p;
  }
}

interface Group {
  campaignId: string | null;
  source: LeadSource;
  leads: number;
  interested: number;
  meetings: number;
  reservations: number;
  doneDeals: number;
  dealValue: number;
  answered: number;
  answerSeconds: number;
  lost: Array<string | null>;
}

const emptyCounts = (): CampaignCounts => ({
  leads: 0,
  interested: 0,
  meetings: 0,
  reservations: 0,
  doneDeals: 0,
  dealValue: 0,
  avgFirstResponseMinutes: null,
  lost: {},
});

/** Adds the groups up under a key: the campaign, the channel, or everything. */
function merge(groups: Group[], key: (g: Group) => string): Array<[string, CampaignCounts]> {
  const out = new Map<string, CampaignCounts & { answered: number; seconds: number }>();
  for (const g of groups) {
    const k = key(g);
    const t = out.get(k) ?? { ...emptyCounts(), answered: 0, seconds: 0 };
    t.leads += g.leads;
    t.interested += g.interested;
    t.meetings += g.meetings;
    t.reservations += g.reservations;
    t.doneDeals += g.doneDeals;
    t.dealValue += g.dealValue;
    t.answered += g.answered;
    t.seconds += g.answerSeconds;
    for (const r of LOST_REASONS) {
      const n = g.lost.filter((x) => x === r).length;
      if (n) t.lost[r] = (t.lost[r] ?? 0) + n;
    }
    out.set(k, t);
  }
  return [...out].map(([k, { answered, seconds, ...c }]) => [k, { ...c, avgFirstResponseMinutes: answered ? Math.round(seconds / answered / 60) : null }]);
}

function toItem(c: CampaignRow, projectName: string | null, leadCount: number): CampaignItem {
  return {
    id: c.id,
    name: c.name,
    channel: c.channel,
    status: c.status,
    project: c.projectId && projectName ? { id: c.projectId, name: projectName } : null,
    startsOn: c.startsOn,
    endsOn: c.endsOn,
    budget: c.budget,
    notes: c.notes,
    leads: leadCount,
    createdAt: c.createdAt.toISOString(),
  };
}

function checkDates(startsOn: string, endsOn: string | null) {
  if (endsOn && endsOn < startsOn) throw new BadRequestException('The end date is before the start date');
}

async function uniqueName<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (e) {
    const err = e as { code?: string; cause?: { code?: string } };
    if ((err.cause?.code ?? err.code) === '23505') throw new ConflictException({ code: 'CAMPAIGN_NAME', message: 'A campaign with this name already exists' });
    throw e;
  }
}

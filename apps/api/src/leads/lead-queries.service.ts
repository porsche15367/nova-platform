import { ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, desc, eq, ilike, inArray, isNotNull, isNull, ne, notInArray, or, sql, type SQL } from 'drizzle-orm';
import { LEAD_STATUSES, normalizePhone, weekStart, type MeetingCounts, type MeetingWindow, type Agenda, type MyLeadCountBlock, type MyLeadCounts, type MyLeadFilters, type LeadDetail, type LeadEvent, type LeadKind, type LeadStage, type LeadStatus, type LeadSummary, type Page } from '@nova/shared';
import { DB } from '../common/tokens';
import type { Db } from '../database/db';
import { clients, leadActions, leadEvents, leads, users } from '../database/schema';
import type { CompanyActor } from '../auth/decorators';
import { addDays, businessDay } from '../common/time';
import { env } from '../config/env';
import { ReservationsService } from '../deals/reservations.service';
import { AccessService } from './access.service';
import { ReferralsService } from './referrals.service';
import { keyset, type Key } from '../common/page';
import { selectLeadPage, selectLeadSummaries } from './lead-query';

/** Sort keys for lead lists. Every order ends with the id, so pages never overlap. */
const K = {
  createdDesc: { col: leads.createdAt, dir: 'desc', cast: 'timestamptz' },
  createdAsc: { col: leads.createdAt, dir: 'asc', cast: 'timestamptz' },
  clock: { col: leads.clockDeadline, dir: 'asc', nullable: true, cast: 'timestamptz' },
  callback: { col: leads.callbackAt, dir: 'asc', nullable: true, cast: 'timestamptz' },
  meeting: { col: leads.meetingAt, dir: 'asc', nullable: true, cast: 'timestamptz' },
  assignedAsc: { col: leads.assignedAt, dir: 'asc', nullable: true, cast: 'timestamptz' },
  assignedDesc: { col: leads.assignedAt, dir: 'desc', nullable: true, cast: 'timestamptz' },
  idAsc: { col: leads.id, dir: 'asc', cast: 'uuid' },
  idDesc: { col: leads.id, dir: 'desc', cast: 'uuid' },
} satisfies Record<string, Key>;
const HISTORY_KEYS: Key[] = [{ col: leadEvents.id, dir: 'desc', cast: 'bigint' }];

export type LeadRow = typeof leads.$inferSelect;

export interface LeadListFilter {
  view?: 'mine' | 'myLeads' | 'waiting' | 'all' | 'callbacks' | 'meetings' | 'overdue';
  kind?: LeadKind;
  status?: LeadStatus;
  stage?: LeadStage;
  q?: string;
  teamId?: string;
  salesUnitId?: string;
  limit?: number;
  cursor?: string;
  /** view=mine only, with the My leads filters. */
  needsAction?: boolean;
  closed?: boolean;
  open?: boolean;
  propertyType?: MyLeadFilters['propertyType'];
  source?: MyLeadFilters['source'];
  assigned?: MyLeadFilters['assigned'];
  /** Not for salesmen. NONE: leads that came from no campaign. */
  campaignId?: string;
  /** view=meetings only. */
  when?: MeetingWindow;
}

/** The most leads one part of the agenda carries. The totals say when there are more. */
const AGENDA_MAX = 200;

const CLOSED_STATUSES = ['NOT_INTERESTED', 'DONE_DEAL'] as const;

/** On the clock (running or run out), or a callback or a meeting whose time has come. */
const needsActionSql = () =>
  sql`(${leads.clockDeadline} is not null or (${leads.status} = 'CALL_BACK' and ${leads.callbackAt} <= now()) or (${leads.status} = 'MEETING' and ${leads.meetingAt} <= now()))`;

/** The start of a business day (YYYY-MM-DD) as an instant. */
const dayStart = (day: string) => sql`(${day}::timestamp at time zone ${env().BUSINESS_TZ})`;

/**
 * Booked meetings by when they are. Late comes first: a meeting this morning with nothing recorded is late, not
 * still "today", so the three never overlap.
 */
const meetingWindowSql = (w: MeetingWindow): SQL => {
  const tomorrow = dayStart(addDays(businessDay(), 1));
  if (w === 'LATE') return sql`${leads.meetingAt} <= now()`;
  if (w === 'TODAY') return sql`(${leads.meetingAt} > now() and ${leads.meetingAt} < ${tomorrow})`;
  return sql`${leads.meetingAt} >= ${tomorrow}`;
};

/** Reading leads: lists, the lead page, its history, the agenda and the counts. */
@Injectable()
export class LeadQueriesService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly access: AccessService,
    private readonly reservations: ReservationsService,
    private readonly referrals: ReferralsService,
  ) {}

  // ---------- reading ----------

  /** The Leads intake header: how many leads wait in Operations, and how many of those have under 5 minutes left. */
  async waitingCount(a: CompanyActor): Promise<{ total: number; nearLimit: number }> {
    const [r] = await this.db
      .select({
        total: sql<number>`count(*)::int`,
        nearLimit: sql<number>`(count(*) filter (where ${leads.clockDeadline} is not null and ${leads.clockDeadline} < now() + interval '5 minutes'))::int`,
      })
      .from(leads)
      .where(and(this.access.leadScope(a), eq(leads.stage, 'OPERATIONS')));
    return { total: r?.total ?? 0, nearLimit: r?.nearLimit ?? 0 };
  }

  /** One page of leads. Access scope and filters first; the keyset cursor is ANDed after them. */
  async list(a: CompanyActor, f: LeadListFilter): Promise<Page<LeadSummary>> {
    const conds: (SQL | undefined)[] = [this.access.leadScope(a)];
    let keys: Key[] = [K.createdDesc, K.idDesc];
    switch (f.view) {
      case 'mine':
        // Everything I hold at the stage the caller asks for (dashboards pass stage).
        conds.push(eq(leads.holderUserId, a.userId));
        keys = [K.clock, K.assignedAsc, K.idAsc];
        break;
      case 'myLeads':
        // The salesman's My leads screen: same base as myCounts().
        conds.push(this.myBase(a), ...this.myFilterConds(f));
        if (f.needsAction) conds.push(needsActionSql());
        if (f.closed) conds.push(inArray(leads.status, [...CLOSED_STATUSES]));
        if (f.open) conds.push(notInArray(leads.status, [...CLOSED_STATUSES]));
        // Whatever is running out of time first, then callbacks by their time, then the newest.
        keys = [K.clock, K.callback, K.assignedDesc, K.idDesc];
        break;
      case 'waiting':
        conds.push(eq(leads.stage, 'OPERATIONS'));
        keys = [K.createdAsc, K.idAsc];
        break;
      case 'callbacks':
        conds.push(eq(leads.holderUserId, a.userId), eq(leads.status, 'CALL_BACK'), isNotNull(leads.callbackAt));
        keys = [K.callback, K.idAsc];
        break;
      case 'meetings':
        // Everyone in the chain sees the meetings in their reach: a salesman their own, a team leader the team's.
        conds.push(eq(leads.status, 'MEETING'), isNotNull(leads.meetingAt), f.when ? meetingWindowSql(f.when) : undefined);
        keys = [K.meeting, K.idAsc];
        break;
      case 'overdue':
        conds.push(isNotNull(leads.clockExpiredAt), isNotNull(leads.clockDeadline));
        keys = [K.clock, K.idAsc];
        break;
    }
    if (f.kind) conds.push(eq(leads.kind, f.kind));
    if (f.status) conds.push(eq(leads.status, f.status));
    if (f.stage) conds.push(eq(leads.stage, f.stage));
    if (f.teamId) conds.push(eq(leads.teamId, f.teamId));
    if (f.salesUnitId) conds.push(eq(leads.salesUnitId, f.salesUnitId));
    if (f.campaignId) {
      if (!this.access.canSeeCampaign(a)) throw new ForbiddenException('Your role cannot filter by campaign');
      conds.push(f.campaignId === 'NONE' ? isNull(leads.campaignId) : eq(leads.campaignId, f.campaignId));
    }
    if (f.q?.trim() && f.view !== 'myLeads') conds.push(this.searchCond(f.q));
    const { limit, cursor, ...filters } = f;
    // The actor is part of the hash: a cursor from another person, company or tab's filters is refused.
    const ks = keyset(keys, { limit, cursor }, { ...filters, u: a.userId, c: a.companyId });
    return selectLeadPage(this.db, and(...conds), ks, { campaign: this.access.canSeeCampaign(a) });
  }

  async getRow(a: CompanyActor, id: string): Promise<LeadRow> {
    const [lead] = await this.db.select().from(leads).where(and(eq(leads.id, id), eq(leads.companyId, a.companyId)));
    if (!lead || !this.access.canSeeLead(a, lead)) throw new NotFoundException('Lead not found');
    return lead;
  }

  async detail(a: CompanyActor, id: string): Promise<LeadDetail> {
    const lead = await this.getRow(a, id);
    const [summary] = await selectLeadSummaries(this.db, eq(leads.id, id), { campaign: this.access.canSeeCampaign(a) });
    const history = this.access.canSeeHistory(a) ? await this.history(a, lead.id, {}) : null;
    const [own] = await this.db
      .select()
      .from(leadActions)
      .where(and(eq(leadActions.leadId, id), eq(leadActions.userId, a.userId)))
      .orderBy(desc(leadActions.createdAt))
      .limit(1);
    const others = await selectLeadSummaries(
      this.db,
      and(eq(leads.clientId, lead.clientId), ne(leads.id, lead.id), this.access.leadScope(a)),
    );
    return {
      ...summary,
      history: history?.items ?? null,
      historyOlder: history?.nextCursor ?? null,
      lastOwnAction: own ? { action: own.action, note: own.note, lostReason: own.lostReason, createdAt: own.createdAt.toISOString() } : null,
      reservations: await this.reservations.onLead(a, lead.id),
      ...(this.access.canSeeReferrer(a) ? { referrer: await this.referrals.of(this.db, lead) } : {}),
      otherRequests: others.map((o) => ({ id: o.id, propertyType: o.propertyType, status: o.status, holder: o.holder })),
    };
  }

  /**
   * One day of callbacks and meetings together, by time, for the caller's leads or their team's. Today starts with what is
   * late: past its time with nothing recorded since. The strip of days counts late ones with today, where they show.
   */
  async agenda(a: CompanyActor, asked?: string): Promise<Agenda> {
    const today = businessDay();
    const day = asked && asked > today ? asked : today;
    // Only one of the two is ever set, by the lead's latest outcome.
    const at = sql`(case when ${leads.status} = 'CALL_BACK' then ${leads.callbackAt} else ${leads.meetingAt} end)`;
    const planned = and(
      this.access.leadScope(a),
      or(and(eq(leads.status, 'CALL_BACK'), isNotNull(leads.callbackAt)), and(eq(leads.status, 'MEETING'), isNotNull(leads.meetingAt))),
    );
    const late = and(planned, sql`${at} <= now()`);
    const onDay = and(planned, sql`${at} > now()`, sql`${at} >= ${dayStart(day)}`, sql`${at} < ${dayStart(addDays(day, 1))}`);
    const view = { orderBy: [sql`${at} asc`, asc(leads.id)], limit: AGENDA_MAX, campaign: this.access.canSeeCampaign(a) };
    const bucket = sql<string>`to_char(greatest(${at}, now()) at time zone ${env().BUSINESS_TZ}, 'YYYY-MM-DD')`;
    const n = sql<number>`count(*)::int`;
    const [items, lateItems, counts, lateCount, dayCount] = await Promise.all([
      selectLeadSummaries(this.db, onDay, view),
      day === today ? selectLeadSummaries(this.db, late, view) : [],
      this.db.select({ day: bucket, n }).from(leads).where(and(planned, sql`${at} < ${dayStart(addDays(today, 7))}`)).groupBy(sql`1`),
      day === today ? this.db.select({ n }).from(leads).where(late) : [{ n: 0 }],
      this.db.select({ n }).from(leads).where(onDay),
    ]);
    const byDay = new Map(counts.map((c) => [c.day, c.n]));
    return {
      day,
      today,
      late: lateItems,
      items,
      lateTotal: lateCount[0]?.n ?? 0,
      total: dayCount[0]?.n ?? 0,
      days: Array.from({ length: 7 }, (_, i) => addDays(today, i)).map((d) => ({ day: d, n: byDay.get(d) ?? 0 })),
    };
  }

  /** Employees for the "who referred them" picker. */
  referrers(a: CompanyActor, q: string) {
    return this.referrals.employees(a.companyId, q);
  }

  async meetingCounts(a: CompanyActor): Promise<MeetingCounts> {
    const n = (w: MeetingWindow) => sql<number>`(count(*) filter (where ${meetingWindowSql(w)}))::int`;
    const [r] = await this.db
      .select({ TODAY: n('TODAY'), UPCOMING: n('UPCOMING'), LATE: n('LATE') })
      .from(leads)
      .where(and(this.access.leadScope(a), eq(leads.status, 'MEETING'), isNotNull(leads.meetingAt)));
    return r ?? { TODAY: 0, UPCOMING: 0, LATE: 0 };
  }

  /** Older history for the lead page's "Show older". Same access as the lead and its history. */
  async historyPage(a: CompanyActor, leadId: string, q: { limit?: number; cursor?: string }): Promise<Page<LeadEvent>> {
    const lead = await this.getRow(a, leadId);
    if (!this.access.canSeeHistory(a)) throw new ForbiddenException('History is not available to you');
    return this.history(a, lead.id, q);
  }

  /** The newest events first in the query, a page at a time; each page is returned oldest to newest for the timeline. */
  private async history(a: CompanyActor, leadId: string, q: { limit?: number; cursor?: string }): Promise<Page<LeadEvent>> {
    const ks = keyset(HISTORY_KEYS, q, { c: a.companyId, lead: leadId });
    const pageRows = await this.db
      .select({ ...ks.select, e: leadEvents, actorName: users.name })
      .from(leadEvents)
      .leftJoin(users, eq(users.id, leadEvents.actorUserId))
      .where(and(eq(leadEvents.leadId, leadId), ks.where))
      .orderBy(...ks.orderBy)
      .limit(ks.limit);
    const pg = ks.page(pageRows, (r) => r);
    const rows = pg.items.reverse();
    // Resolve user ids mentioned in event data to names, so the screen can read "Omar Hassan > Mahmoud Nabil".
    const ids = new Set<string>();
    for (const r of rows) for (const k of ['fromUserId', 'toUserId', 'holderUserId']) {
      const v = r.e.data[k];
      if (typeof v === 'string') ids.add(v);
    }
    const names = ids.size
      ? new Map(
          (await this.db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, [...ids]))).map(
            (u) => [u.id, u.name],
          ),
        )
      : new Map<string, string>();
    const items = rows.map((r) => ({
      id: String(r.e.id),
      type: r.e.type,
      actor: r.e.actorUserId ? { id: r.e.actorUserId, name: r.actorName ?? '' } : null,
      data: {
        ...r.e.data,
        fromName: names.get(r.e.data.fromUserId as string) ?? undefined,
        toName: names.get(r.e.data.toUserId as string) ?? undefined,
        holderName: names.get(r.e.data.holderUserId as string) ?? undefined,
      },
      createdAt: r.e.createdAt.toISOString(),
    }));
    return { items, nextCursor: pg.nextCursor };
  }

  /** Callbacks for the signed-in salesman, soonest first. */
  async callbacks(a: CompanyActor) {
    return (await this.list(a, { view: 'callbacks', limit: 100 })).items;
  }

  /** Counts for the tabs on the salesman's screen. */
  /** The leads a salesman holds right now in this company: the same set for the My leads list and its counts. */
  private myBase(a: CompanyActor): SQL {
    return and(eq(leads.companyId, a.companyId), eq(leads.holderUserId, a.userId), eq(leads.stage, 'SALESMAN'))!;
  }

  /** Name, or 4+ digits of the phone. */
  private searchCond(raw: string): SQL | undefined {
    const q = `%${raw.trim().replace(/[%_]/g, '')}%`;
    const digits = normalizePhone(raw);
    return or(ilike(clients.name, q), digits.length >= 4 ? ilike(clients.phone, `%${digits}%`) : undefined);
  }

  /** Search and Filters on My leads, shared by the list and the counts so the two always agree. */
  private myFilterConds(f: MyLeadFilters): SQL[] {
    const out: (SQL | undefined)[] = [];
    if (f.q?.trim()) out.push(this.searchCond(f.q));
    if (f.propertyType) out.push(eq(leads.propertyType, f.propertyType));
    if (f.source) out.push(eq(leads.source, f.source));
    if (f.assigned) {
      const today = businessDay();
      if (f.assigned === 'TODAY') out.push(sql`${leads.assignedAt} >= ${dayStart(today)}`);
      if (f.assigned === 'WEEK') out.push(sql`${leads.assignedAt} >= ${dayStart(weekStart(today))}`);
      if (f.assigned === 'OLDER') out.push(sql`${leads.assignedAt} < ${dayStart(weekStart(today))}`);
    }
    return out.filter((c): c is SQL => !!c);
  }

  /**
   * The salesman's own leads, counted by type and status in one grouped query, with the same search and Filters as the
   * list. fresh, cold, callbacks and needsAction at the top ignore the filters: they feed the menu badges.
   */
  async myCounts(a: CompanyActor, f: MyLeadFilters = {}): Promise<MyLeadCounts> {
    const mine = this.myBase(a);
    const grouped = (where: SQL | undefined) =>
      this.db
        .select({
          kind: leads.kind,
          status: leads.status,
          n: sql<number>`count(*)::int`,
          due: sql<number>`(count(*) filter (where ${needsActionSql()}))::int`,
          meetings: sql<number>`(count(*) filter (where ${leads.status} = 'MEETING' and ${leads.meetingAt} < ${dayStart(addDays(businessDay(), 1))}))::int`,
        })
        .from(leads)
        .innerJoin(clients, eq(clients.id, leads.clientId))
        .where(where)
        .groupBy(leads.kind, leads.status);
    const filters = this.myFilterConds(f);
    const [rows, all] = await Promise.all([grouped(and(mine, ...filters)), filters.length ? grouped(mine) : null]);
    const block = (kind?: LeadKind): MyLeadCountBlock => {
      const byStatus = Object.fromEntries(LEAD_STATUSES.map((st) => [st, 0])) as MyLeadCountBlock['byStatus'];
      let open = 0;
      let closed = 0;
      let needsAction = 0;
      for (const r of rows) {
        if (kind && r.kind !== kind) continue;
        byStatus[r.status] += r.n;
        if ((CLOSED_STATUSES as readonly string[]).includes(r.status)) closed += r.n;
        else open += r.n;
        needsAction += r.due;
      }
      return { open, closed, needsAction, byStatus };
    };
    const unfiltered = all ?? rows;
    const sum = (pick: (r: (typeof rows)[number]) => number) => unfiltered.reduce((n, r) => n + pick(r), 0);
    const openOf = (kind: LeadKind) => sum((r) => (r.kind === kind && !(CLOSED_STATUSES as readonly string[]).includes(r.status) ? r.n : 0));
    return {
      fresh: openOf('FRESH'),
      cold: openOf('COLD'),
      callbacks: sum((r) => (r.status === 'CALL_BACK' ? r.n : 0)),
      meetings: sum((r) => r.meetings),
      needsAction: sum((r) => r.due),
      ALL: block(),
      FRESH: block('FRESH'),
      COLD: block('COLD'),
    };
  }
}

import { BadRequestException, ConflictException, ForbiddenException, HttpException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, desc, eq, ilike, inArray, isNotNull, isNull, ne, notInArray, or, sql, type SQL } from 'drizzle-orm';
import {
  CONTRACT_PAGES_REQUIRED,
  DEAL_ACTIONS,
  RECYCLABLE_STATUSES,
  LEAD_STATUSES,
  normalizePhone,
  weekStart,
  meetingRemindAt,
  meetingResultNeeded,
  NOT_REACHABLE_LIMIT,
  valueGap,
  VALUE_FAR,
  type MeetingCounts,
  type MeetingWindow,
  type Agenda,
  type ReferrerInput,
  type AssignableTarget,
  type MyLeadCountBlock,
  type MyLeadCounts,
  type MyLeadFilters,
  type CreateLeadInput,
  type DuplicateCheck,
  type LeadDetail,
  type LeadEvent,
  type LeadKind,
  type LeadStage,
  type LeadStatus,
  type LeadSummary,
  type Page,
  type RecordActionInput,
  type Role,
} from '@nova/shared';
import { DB } from '../common/tokens';
import type { Db, Tx } from '../database/db';
import {
  attachments,
  clients,
  deals,
  developers,
  leadActions,
  leadEvents,
  leads,
  memberships,
  orgUnits,
  projects,
  properties,
  users,
} from '../database/schema';
import { hasRole, unitsWithRole } from '../auth/actor';
import type { CompanyActor } from '../auth/decorators';
import { awayToday } from '../org/away';
import { OrgService } from '../org/org.service';
import { SettingsService } from '../settings/settings.service';
import { NotificationsService } from '../notifications/notifications.service';
import { ClockService } from '../clock/clock.service';
import { PerformanceService } from '../performance/performance.service';
import { addDays, businessDay, minutesFromNow } from '../common/time';
import { env } from '../config/env';
import { PlansService } from '../deals/plans.service';
import { CampaignsService } from '../campaigns/campaigns.service';
import { ReservationsService } from '../deals/reservations.service';
import { AccessService } from './access.service';
import { ReferralsService } from './referrals.service';
import { AssignmentService, type AssignResult } from './assignment.service';
import { keyset, STRUCTURE_MAX, warnIfCapped, type Key } from '../common/page';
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
import { logEvent } from './events';

type LeadRow = typeof leads.$inferSelect;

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

const STAGE_RANK: Record<LeadStage, number> = { OPERATIONS: 0, SALES_MANAGER: 1, TEAM_LEADER: 2, SALESMAN: 3 };
/** Adding and importing leads is Operations' job only. */
const CREATOR_ROLES: Role[] = ['OPERATIONS'];
/** Managers may still look a client up by phone, without adding. */
const LOOKUP_ROLES: Role[] = ['OPERATIONS', 'GM', 'DIRECTOR', 'ADMIN', 'SALES_MANAGER', 'TEAM_LEADER'];

/** The number as people dial it. A local mobile whose leading 0 Excel dropped (1022223333) gets it back. */
function phoneForDisplay(typed: string, normalized: string): string {
  const t = typed.trim();
  if (/^1\d{9}$/.test(t.replace(/\D/g, '')) && !/^\+|^00/.test(t) && normalized === '20' + t.replace(/\D/g, '')) return '0' + normalized.slice(2);
  return t;
}

@Injectable()
export class LeadsService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly access: AccessService,
    private readonly assignment: AssignmentService,
    private readonly org: OrgService,
    private readonly settings: SettingsService,
    private readonly notify: NotificationsService,
    private readonly clock: ClockService,
    private readonly perf: PerformanceService,
    private readonly plans: PlansService,
    private readonly campaigns: CampaignsService,
    private readonly reservations: ReservationsService,
    private readonly referrals: ReferralsService,
  ) {}

  // ---------- intake ----------

  /** Operations checks the phone first, so the same client is never created twice. */
  async checkPhone(a: CompanyActor, phone: string): Promise<DuplicateCheck> {
    // Only the people who add leads look clients up by phone; anyone else would see clients they don't handle.
    if (!hasRole(a, 'CEO', ...LOOKUP_ROLES)) throw new ForbiddenException('Your role cannot look up clients by phone');
    const norm = normalizePhone(phone);
    const [client] = await this.db
      .select({ id: clients.id, name: clients.name, phone: clients.phoneDisplay })
      .from(clients)
      .where(and(eq(clients.companyId, a.companyId), eq(clients.phone, norm)));
    if (!client) return { client: null, requests: [] };
    const all = await selectLeadSummaries(this.db, eq(leads.clientId, client.id), {
      orderBy: desc(leads.createdAt),
      limit: 20,
    });
    return {
      client,
      requests: all.map((l) => ({
        id: l.id,
        propertyType: l.propertyType,
        project: l.project,
        status: l.status,
        salesman: l.salesman,
        team: l.team,
        salesManager: l.salesManager,
      })),
    };
  }

  async create(a: CompanyActor, input: CreateLeadInput) {
    if (!hasRole(a, ...CREATOR_ROLES)) throw new ForbiddenException('Only Operations can add leads');
    const phone = normalizePhone(input.phone);
    if (phone.length < 8) throw new BadRequestException('Phone number looks too short');
    if (input.budgetMin && input.budgetMax && input.budgetMin > input.budgetMax) {
      throw new BadRequestException('Budget from is higher than budget to');
    }

    const result = await this.db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(clients)
        .where(and(eq(clients.companyId, a.companyId), eq(clients.phone, phone)));
      const client =
        existing ??
        (
          await tx
            .insert(clients)
            .values({
              companyId: a.companyId,
              name: input.clientName.trim(),
              phone,
              phoneDisplay: phoneForDisplay(input.phone, phone),
              createdBy: a.userId,
            })
            .returning()
        )[0];

      const rules = await this.settings.rules(a.companyId, tx);
      const kind = input.kind ?? 'FRESH';
      const campaign = await this.campaigns.forLead(tx, a.companyId, { id: input.campaignId, name: input.campaign });
      if (!campaign && kind === 'FRESH') throw new BadRequestException({ code: 'CAMPAIGN_REQUIRED', message: 'Pick the campaign this lead came from' });
      // The campaign's channel is the source, so the two never disagree.
      const source = campaign?.channel ?? input.source;
      if (!source) throw new BadRequestException('Pick where the lead came from');
      const referrer = input.referrer
        ? await this.referrals.resolve(tx, a.companyId, client.id, input.referrer)
        : await this.referrals.fromText(tx, a.companyId, client.id, input.referredBy);
      const timed = kind === 'FRESH' || rules.coldCallsUseClock;
      const now = new Date();
      // Only Operations adds leads, so every new lead starts in Operations.
      const stage: LeadStage = 'OPERATIONS';
      const [lead] = await tx
        .insert(leads)
        .values({
          companyId: a.companyId,
          clientId: client.id,
          kind,
          source,
          campaignId: campaign?.id ?? null,
          ...referrer,
          project: input.project ?? null,
          developer: input.developer ?? null,
          propertyType: input.propertyType ?? null,
          rooms: input.rooms ?? null,
          bathrooms: input.bathrooms ?? null,
          budgetMin: input.budgetMin ?? null,
          budgetMax: input.budgetMax ?? null,
          note: input.note ?? null,
          stage,
          holderUserId: a.userId,
          assignedAt: now,
          clockDeadline: timed ? minutesFromNow(rules.clockMinutes, now) : null,
          clockSeq: 1,
          createdBy: a.userId,
        })
        .returning();
      await logEvent(tx, {
        companyId: a.companyId,
        leadId: lead.id,
        type: 'CREATED',
        actorUserId: a.userId,
        data: { existingClient: !!existing, kind, source, campaign: campaign?.name ?? null, stage, holderUserId: a.userId },
      });

      let routed: AssignResult | null = null;
      if (input.sendToSalesmanId) {
        routed = await this.routeToExistingSalesman(tx, a, lead, client.id, input.sendToSalesmanId);
      }
      return { lead: routed?.lead ?? lead, routed, existingClient: !!existing };
    });

    if (result.routed) await this.afterAssign(result.routed, a.userId);
    else if (result.lead.clockDeadline) await this.clock.scheduleExpiry(result.lead.id, result.lead.clockSeq, result.lead.clockDeadline);
    return { id: result.lead.id, existingClient: result.existingClient };
  }

  /** Rows that failed validation arrive as an error string, so one bad row doesn't block the rest. */
  async createMany(a: CompanyActor, rows: Array<CreateLeadInput | { error: string }>) {
    if (!hasRole(a, ...CREATOR_ROLES)) throw new ForbiddenException('Only Operations can add leads');
    const out: Array<{ row: number; id?: string; error?: string; code?: string }> = [];
    for (const [i, r] of rows.entries()) {
      if ('error' in r) {
        out.push({ row: i + 1, error: r.error });
        continue;
      }
      try {
        const { id } = await this.create(a, r);
        out.push({ row: i + 1, id });
      } catch (e) {
        // The code lets the screen say it in the reader's language.
        const body = e instanceof HttpException ? (e.getResponse() as { code?: string }) : undefined;
        out.push({ row: i + 1, error: (e as Error).message, code: body?.code });
      }
    }
    return out;
  }

  private async routeToExistingSalesman(tx: Tx, a: CompanyActor, lead: LeadRow, clientId: string, salesmanId: string) {
    const [handles] = await tx
      .select({ id: leads.id })
      .from(leads)
      .where(and(eq(leads.clientId, clientId), eq(leads.salesmanId, salesmanId), ne(leads.id, lead.id)));
    if (!handles) throw new BadRequestException('That salesman does not handle this client');
    return this.assignment.assign(tx, lead, salesmanId, {
      mode: 'ROUTE',
      byUserId: a.userId,
      reason: 'Existing client, sent to the salesman who already handles them',
    });
  }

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

  /** Sets, corrects or clears who referred the client. */
  async setReferrer(a: CompanyActor, leadId: string, input: ReferrerInput | null) {
    await this.db.transaction(async (tx) => {
      const [lead] = await tx
        .select()
        .from(leads)
        .where(and(eq(leads.id, leadId), eq(leads.companyId, a.companyId)))
        .for('update');
      if (!lead || !this.access.canSeeLead(a, lead)) throw new NotFoundException('Lead not found');
      const next = await this.referrals.resolve(tx, a.companyId, lead.clientId, input);
      if (next.referredByClientId === lead.referredByClientId && next.referredByUserId === lead.referredByUserId && next.referredByName === lead.referredByName) return;
      const [was, now] = [await this.referrals.of(tx, lead), await this.referrals.of(tx, next)];
      await tx.update(leads).set({ ...next, updatedAt: new Date() }).where(eq(leads.id, leadId));
      await logEvent(tx, { companyId: a.companyId, leadId, type: 'REFERRAL_CHANGED', actorUserId: a.userId, data: { from: was?.name ?? null, to: now?.name ?? null, kind: now?.kind ?? null } });
    });
    return { ok: true };
  }

  async meetingCounts(a: CompanyActor): Promise<MeetingCounts> {
    const n = (w: MeetingWindow) => sql<number>`(count(*) filter (where ${meetingWindowSql(w)}))::int`;
    const [r] = await this.db
      .select({ TODAY: n('TODAY'), UPCOMING: n('UPCOMING'), LATE: n('LATE') })
      .from(leads)
      .where(and(this.access.leadScope(a), eq(leads.status, 'MEETING'), isNotNull(leads.meetingAt)));
    return r ?? { TODAY: 0, UPCOMING: 0, LATE: 0 };
  }

  /** Corrects a lead's campaign, and its source with it. Taking it off is for cold calls only. */
  async setCampaign(a: CompanyActor, leadId: string, campaignId: string | null) {
    await this.db.transaction(async (tx) => {
      const [lead] = await tx
        .select()
        .from(leads)
        .where(and(eq(leads.id, leadId), eq(leads.companyId, a.companyId)))
        .for('update');
      if (!lead || !this.access.canSeeLead(a, lead)) throw new NotFoundException('Lead not found');
      if (lead.campaignId === campaignId) return;
      if (!campaignId && lead.kind === 'FRESH') throw new BadRequestException({ code: 'CAMPAIGN_REQUIRED', message: 'A fresh lead needs a campaign' });
      const next = await this.campaigns.forLead(tx, a.companyId, { id: campaignId });
      const was = lead.campaignId ? await this.campaigns.nameOf(tx, lead.campaignId) : null;
      await tx
        .update(leads)
        .set({ campaignId: next?.id ?? null, source: next?.channel ?? lead.source, updatedAt: new Date() })
        .where(eq(leads.id, leadId));
      await logEvent(tx, {
        companyId: a.companyId,
        leadId,
        type: 'CAMPAIGN_CHANGED',
        actorUserId: a.userId,
        data: { from: was, to: next?.name ?? null, source: next?.channel ?? lead.source },
      });
    });
    return { ok: true };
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

  // ---------- hand-offs ----------

  /** Who this person may hand the lead to, least loaded first. */
  async targets(a: CompanyActor, leadId: string): Promise<AssignableTarget[]> {
    const lead = await this.getRow(a, leadId);
    let rows: Array<{ userId: string; name: string; role: Role; orgUnitId: string }> = [];
    if (hasRole(a, 'CEO', 'GM', 'DIRECTOR')) {
      rows = await this.org.membersByRole(a.companyId, ['SALES_MANAGER', 'TEAM_LEADER', 'SALESMAN']);
    } else {
      if (hasRole(a, 'OPERATIONS') && lead.stage === 'OPERATIONS') {
        rows.push(...(await this.org.membersByRole(a.companyId, ['SALES_MANAGER'])));
      }
      for (const unitId of unitsWithRole(a, 'SALES_MANAGER')) {
        const teams = await this.org.childUnits(a.companyId, unitId, 'TEAM');
        const roles: Role[] = lead.stage === 'SALESMAN' ? ['TEAM_LEADER', 'SALESMAN'] : ['TEAM_LEADER'];
        rows.push(...(await this.org.membersOf(a.companyId, teams.map((t) => t.id), roles)));
      }
      for (const teamId of unitsWithRole(a, 'TEAM_LEADER')) {
        rows.push(...(await this.org.membersOf(a.companyId, [teamId], ['SALESMAN'])));
      }
    }
    rows = warnIfCapped(
      rows.filter((r, i) => r.userId !== lead.holderUserId && rows.findIndex((x) => x.userId === r.userId) === i).slice(0, STRUCTURE_MAX),
      'move targets',
    );
    const unitIds = [...new Set(rows.map((r) => r.orgUnitId))];
    const unitNames = unitIds.length
      ? new Map(
          (await this.db.select().from(orgUnits).where(inArray(orgUnits.id, unitIds))).map((u) => [u.id, u.name]),
        )
      : new Map<string, string>();
    const load = await this.assignment.openLoad(this.db, a.companyId, rows.map((r) => r.userId));
    const away = await awayToday(this.db, a.companyId, rows.map((r) => r.userId));
    return rows
      .map((r) => ({
        id: r.userId,
        name: r.name,
        role: r.role,
        teamName: unitNames.get(r.orgUnitId) ?? null,
        openFresh: load.get(r.userId) ?? 0,
        awayUntil: away.get(r.userId) ?? null,
      }))
      // Whoever is on leave comes last.
      .sort((x, y) => Number(!!x.awayUntil) - Number(!!y.awayUntil) || x.openFresh - y.openFresh || x.name.localeCompare(y.name));
  }

  /** Route down the chain or move sideways. Who can do what follows the org chart. */
  async assign(a: CompanyActor, leadId: string, toUserId: string, reason?: string | null, expectHolderId?: string | null) {
    const res = await this.db.transaction(async (tx) => {
      const [lead] = await tx
        .select()
        .from(leads)
        .where(and(eq(leads.id, leadId), eq(leads.companyId, a.companyId)))
        .for('update');
      if (!lead || !this.access.canSeeLead(a, lead)) throw new NotFoundException('Lead not found');
      await this.expectHolder(tx, lead, expectHolderId);
      // On its way down a lead stops at each level, so someone who leads a team and also sells gets it as team leader.
      const down = lead.teamId && unitsWithRole(a, 'TEAM_LEADER').includes(lead.teamId);
      const as: Role | undefined = lead.stage === 'OPERATIONS' ? 'SALES_MANAGER' : lead.stage === 'SALESMAN' || down ? undefined : 'TEAM_LEADER';
      const target = await this.org.position(a.companyId, toUserId, tx, as);
      if (!target) throw new BadRequestException('That person is not in this company, or their login is turned off');
      this.assertCanAssign(a, lead, target, toUserId);
      // A plain move keeps the status and starts a new clock, so a Not interested lead would come back
      // as "Not interested, overdue". Recycle is the way to give a closed lead another go: it resets to New.
      if (RECYCLABLE_STATUSES.includes(lead.status)) {
        // 409: usually the salesman closed it while a manager had Move open.
        throw new ConflictException({ code: 'USE_RECYCLE', message: 'Not interested and Not reachable leads are recycled, not moved' });
      }
      const targetStage: LeadStage =
        target.role === 'SALESMAN' ? 'SALESMAN' : target.role === 'TEAM_LEADER' ? 'TEAM_LEADER' : 'SALES_MANAGER';
      // Sending a lead out of the Operations queue is the normal route down, whoever in head office does it.
      const goingDown =
        (lead.holderUserId === a.userId || lead.stage === 'OPERATIONS') && STAGE_RANK[targetStage] > STAGE_RANK[lead.stage];
      if (!goingDown && !reason?.trim() && lead.holderUserId !== a.userId) {
        throw new BadRequestException('Give a reason for moving this lead');
      }
      return this.assignment.assign(tx, lead, toUserId, {
        mode: goingDown ? 'ROUTE' : 'MOVE',
        byUserId: a.userId,
        as,
        reason: reason ?? null,
      });
    });
    await this.afterAssign(res, a.userId);
    return { ok: true };
  }

  private assertCanAssign(a: CompanyActor, lead: LeadRow, target: { role: Role; salesUnitId: string | null; teamId: string | null }, toUserId: string) {
    if (hasRole(a, 'CEO', 'GM', 'DIRECTOR')) return;
    if (hasRole(a, 'OPERATIONS') && lead.stage === 'OPERATIONS' && target.role === 'SALES_MANAGER') return;
    const myUnits = unitsWithRole(a, 'SALES_MANAGER');
    if (
      lead.salesUnitId &&
      myUnits.includes(lead.salesUnitId) &&
      target.salesUnitId &&
      myUnits.includes(target.salesUnitId) &&
      // A new lead passes every level: the SM hands it to a team leader, who picks the salesman.
      // Once it is with a salesman, the SM may switch it to another salesman in the unit.
      (target.role === 'TEAM_LEADER' || (target.role === 'SALESMAN' && lead.stage === 'SALESMAN'))
    )
      return;
    const myTeams = unitsWithRole(a, 'TEAM_LEADER');
    if (lead.teamId && myTeams.includes(lead.teamId) && target.teamId && myTeams.includes(target.teamId) && target.role === 'SALESMAN')
      return;
    void toUserId;
    throw new ForbiddenException('You cannot hand this lead to that person');
  }

  /** Give a Not interested or Not reachable lead to another salesman. */
  async recycle(a: CompanyActor, leadId: string, toUserId: string, reason?: string | null, expectHolderId?: string | null) {
    const rules = await this.settings.rules(a.companyId);
    if (!hasRole(a, 'CEO', ...rules.recycleRoles)) throw new ForbiddenException('Your role cannot recycle leads');
    const res = await this.db.transaction(async (tx) => {
      const [lead] = await tx
        .select()
        .from(leads)
        .where(and(eq(leads.id, leadId), eq(leads.companyId, a.companyId)))
        .for('update');
      if (!lead || !this.access.canSeeLead(a, lead)) throw new NotFoundException('Lead not found');
      await this.expectHolder(tx, lead, expectHolderId);
      if (!RECYCLABLE_STATUSES.includes(lead.status)) {
        throw new BadRequestException('Only Not interested or Not reachable leads can be recycled');
      }
      const target = await this.org.position(a.companyId, toUserId, tx);
      if (!target || target.role !== 'SALESMAN') throw new BadRequestException('Recycle to a salesman');
      this.assertCanAssign(a, lead, target, toUserId);
      return this.assignment.assign(tx, lead, toUserId, { mode: 'RECYCLE', byUserId: a.userId, reason });
    });
    await this.afterAssign(res, a.userId);
    return { ok: true };
  }

  /**
   * The caller saw the lead with this holder. If it has moved since (another manager got there first),
   * refuse with 409 and say who has it now, instead of silently moving it again. Undefined skips the check.
   */
  private async expectHolder(tx: Tx, lead: { holderUserId: string | null }, expected: string | null | undefined) {
    if (expected === undefined || lead.holderUserId === expected) return;
    const [now] = lead.holderUserId ? await tx.select({ name: users.name }).from(users).where(eq(users.id, lead.holderUserId)) : [];
    throw new ConflictException({
      code: 'HOLDER_CHANGED',
      holder: now?.name ?? null,
      message: now ? `Someone else moved this lead first. It is now with ${now.name}.` : 'Someone else moved this lead first.',
    });
  }

  /** After a hand-off commits: stop the old clock, start the new one, tell the people involved. */
  async afterAssign(res: AssignResult, byUserId: string | null, extraRecipients: string[] = []) {
    const l = res.lead;
    await this.clock.cancelExpiry(l.id, res.clock.previousSeq);
    if (res.clock.deadline) await this.clock.scheduleExpiry(l.id, res.clock.seq, res.clock.deadline);
    const label = await this.assignment.leadLabel(this.db, l);
    const info = await this.assignment.leadInfo(this.db, l);
    await this.notify.send([l.holderUserId!], {
      companyId: l.companyId,
      type: 'LEAD_ASSIGNED',
      title: 'New lead for you',
      body: res.clock.deadline ? `${label}. Take a first action within the time limit.` : label,
      leadId: l.id,
      data: { ...info, byUserId, deadline: res.clock.deadline?.toISOString() ?? null },
    });
    const others = [res.fromUserId, ...extraRecipients].filter(
      (u): u is string => !!u && u !== byUserId && u !== l.holderUserId,
    );
    if (others.length) {
      await this.notify.send(others, {
        companyId: l.companyId,
        type: 'LEAD_MOVED',
        title: 'Lead moved',
        body: `${label} was moved to someone else.`,
        leadId: l.id,
        data: { ...info, byUserId },
      });
    }
  }

  // ---------- salesman actions ----------

  /**
   * Marks an Inventory unit Reserved (reservation) or Sold (done deal) for this lead's deal.
   * A unit is free if it is Available, or Reserved by an earlier reservation on this same lead
   * that Finance hasn't cancelled. The status check sits in the UPDATE, so two salesmen can't take one unit.
   */
  private async takeUnit(tx: Tx, companyId: string, leadId: string, propertyId: string, kind: 'RESERVATION' | 'DONE_DEAL') {
    const [p] = await tx
      .select({ id: properties.id, code: properties.code, status: properties.status, price: properties.price, project: projects.name, developer: developers.name })
      .from(properties)
      .innerJoin(projects, eq(projects.id, properties.projectId))
      .innerJoin(developers, eq(developers.id, projects.developerId))
      .where(and(eq(properties.id, propertyId), eq(properties.companyId, companyId)));
    if (!p) throw new BadRequestException('Pick a unit from Inventory');
    const heldByThisLead = sql`exists (select 1 from ${deals} where ${deals.propertyId} = ${properties.id} and ${deals.leadId} = ${leadId}
      and ${deals.kind} = 'RESERVATION' and ${deals.financeStatus} <> 'CANCELLED')`;
    // A unit Operations released by hand can still carry another lead's live deal. Until Finance cancels that deal,
    // nobody else can take the unit, so a unit never has two open deals.
    const heldElsewhere = sql`exists (select 1 from ${deals} where ${deals.propertyId} = ${properties.id} and ${deals.leadId} <> ${leadId}
      and ${deals.financeStatus} <> 'CANCELLED')`;
    const [taken] = await tx
      .update(properties)
      .set({ status: kind === 'DONE_DEAL' ? 'SOLD' : 'RESERVED', updatedAt: new Date() })
      .where(
        and(
          eq(properties.id, p.id),
          or(eq(properties.status, 'AVAILABLE'), and(eq(properties.status, 'RESERVED'), heldByThisLead)),
          sql`not ${heldElsewhere}`,
        ),
      )
      .returning({ id: properties.id });
    if (!taken) {
      if (p.status === 'AVAILABLE') {
        throw new ConflictException(`Unit ${p.code} still has an open deal from another client. Ask Finance to cancel that deal first`);
      }
      throw new ConflictException(`Unit ${p.code} is already ${p.status === 'SOLD' ? 'sold' : 'reserved'}`);
    }
    return p;
  }

  async recordAction(a: CompanyActor, leadId: string, input: RecordActionInput) {
    const isDeal = DEAL_ACTIONS.includes(input.action);
    if (input.action === 'CALL_BACK') {
      if (!input.callbackAt) throw new BadRequestException('Pick a date and time for the callback');
      if (new Date(input.callbackAt).getTime() < Date.now() - 60_000) {
        throw new BadRequestException('The callback time has passed');
      }
    }
    if (input.action === 'MEETING') {
      if (!input.meetingAt || !input.meetingPlace) throw new BadRequestException({ code: 'MEETING_TIME', message: 'Pick the date, time and place of the meeting' });
      if (new Date(input.meetingAt).getTime() < Date.now() - 60_000) throw new BadRequestException('The meeting time has passed');
    }
    if (input.action === 'NOT_INTERESTED') {
      if (!input.lostReason) throw new BadRequestException({ code: 'LOST_REASON', message: 'Pick why the client is not interested' });
      if (input.lostReason === 'OTHER' && !input.note?.trim()) throw new BadRequestException({ code: 'LOST_REASON', message: 'Write the reason in the note' });
    }
    if (isDeal) {
      if (!(input.deal?.propertyId || input.deal?.unit?.trim()) || !(input.deal.value > 0)) {
        throw new BadRequestException('Pick the unit and add the deal value');
      }
      if ((input.contractAttachmentIds ?? []).length !== CONTRACT_PAGES_REQUIRED) {
        throw new BadRequestException(`Attach the first ${CONTRACT_PAGES_REQUIRED} pages of the developer contract`);
      }
    }

    const out = await this.db.transaction(async (tx) => {
      const [lead] = await tx
        .select()
        .from(leads)
        .where(and(eq(leads.id, leadId), eq(leads.companyId, a.companyId)))
        .for('update');
      if (!lead) throw new NotFoundException('Lead not found');
      if (lead.holderUserId !== a.userId || lead.stage !== 'SALESMAN') {
        throw new ForbiddenException('Only the salesman holding this lead can record an action');
      }
      if (!isDeal) {
        const [sold] = await tx
          .select({ id: deals.id })
          .from(deals)
          .where(and(eq(deals.leadId, leadId), eq(deals.kind, 'DONE_DEAL'), ne(deals.financeStatus, 'CANCELLED')))
          .limit(1);
        // The sale would drop out of the lead while the deal itself still counts.
        if (sold) throw new ConflictException({ code: 'DEAL_DONE', message: 'This client has a done deal. Finance cancels the deal first if it fell through' });
      }
      const now = new Date();
      // The booked meeting's time has come: say first whether it took place, so a no-show isn't lost.
      const resultNeeded = meetingResultNeeded(lead, now);
      if (resultNeeded && !input.meetingResult) {
        throw new BadRequestException({ code: 'MEETING_RESULT', message: 'Say whether the meeting took place' });
      }
      const meetingAt = input.action === 'MEETING' ? new Date(input.meetingAt!) : null;
      const callbackAt = input.action === 'CALL_BACK' ? new Date(input.callbackAt!) : null;
      const remindAt = meetingAt ? meetingRemindAt(meetingAt, now) : callbackAt;
      const lostReason = input.action === 'NOT_INTERESTED' ? input.lostReason! : null;
      const attempts = input.action === 'NOT_REACHABLE' ? lead.notReachableCount + 1 : 0;
      const [action] = await tx
        .insert(leadActions)
        .values({
          companyId: a.companyId,
          leadId,
          userId: a.userId,
          action: input.action,
          note: input.note ?? null,
          callbackAt,
          meetingAt,
          meetingPlace: meetingAt ? input.meetingPlace! : null,
          meetingResult: resultNeeded ? input.meetingResult! : null,
          lostReason,
        })
        .returning();

      const firstSinceAssigned = !lead.firstActionAt;
      const clockWasRunning = !!lead.clockDeadline;
      const [updated] = await tx
        .update(leads)
        .set({
          status: input.action,
          lastActionAt: now,
          firstActionAt: lead.firstActionAt ?? now,
          callbackAt,
          meetingAt,
          meetingPlace: action.meetingPlace,
          lostReason,
          notReachableCount: attempts,
          callbackRemindAt: remindAt,
          callbackMissAt: null,
          autoSwitchDueAt: null,
          clockDeadline: null,
          clockSeq: clockWasRunning ? lead.clockSeq + 1 : lead.clockSeq,
          updatedAt: now,
        })
        .where(eq(leads.id, leadId))
        .returning();

      await this.perf.recordAction(tx, {
        companyId: a.companyId,
        userId: a.userId,
        leadId,
        actionId: action.id,
        action: input.action,
        responseSeconds:
          firstSinceAssigned && lead.assignedAt ? Math.round((now.getTime() - lead.assignedAt.getTime()) / 1000) : null,
        at: now,
      });

      await logEvent(tx, {
        companyId: a.companyId,
        leadId,
        type: 'ACTION',
        actorUserId: a.userId,
        data: {
          action: input.action,
          note: input.note ?? null,
          callbackAt: callbackAt?.toISOString() ?? null,
          ...(meetingAt ? { meetingAt: meetingAt.toISOString(), meetingPlace: action.meetingPlace } : {}),
          ...(action.meetingResult ? { meetingResult: action.meetingResult, metAt: lead.meetingAt?.toISOString() } : {}),
          ...(lostReason ? { lostReason } : {}),
          ...(attempts ? { attempt: attempts } : {}),
          minutesToAction:
            firstSinceAssigned && lead.assignedAt ? Math.round((now.getTime() - lead.assignedAt.getTime()) / 60000) : null,
        },
      });

      let dealId: string | null = null;
      let planMissing = false;
      if (isDeal) {
        const ids = input.contractAttachmentIds!;
        const files = await tx
          .select()
          .from(attachments)
          .where(
            and(
              inArray(attachments.id, ids),
              eq(attachments.companyId, a.companyId),
              eq(attachments.uploadedBy, a.userId),
              isNull(attachments.ownerId),
            ),
          );
        if (files.length !== CONTRACT_PAGES_REQUIRED) throw new BadRequestException('Upload the 5 contract pages again');
        const kind = input.action as 'RESERVATION' | 'DONE_DEAL';
        const unit = input.deal!.propertyId ? await this.takeUnit(tx, a.companyId, leadId, input.deal!.propertyId, kind) : null;
        const value = Math.round(input.deal!.value);
        const gap = valueGap(value, unit?.price);
        if (unit && gap !== null && !input.deal!.confirmValue) {
          // Nothing is saved: the app asks "is this right?" and sends the same deal again with confirmValue.
          throw new BadRequestException({
            code: VALUE_FAR,
            message: `The value is ${Math.abs(gap)}% ${gap < 0 ? 'below' : 'above'} this unit's list price of EGP ${unit.price.toLocaleString('en-US')}. Check for a missing or an extra zero. If it is right, update the app or use the website to confirm it`,
            listPrice: unit.price,
            percent: gap,
          });
        }
        const rules = await this.settings.rules(a.companyId, tx);
        const [deal] = await tx
          .insert(deals)
          .values({
            companyId: a.companyId,
            leadId,
            clientId: lead.clientId,
            salesmanId: a.userId,
            teamId: lead.teamId,
            salesUnitId: lead.salesUnitId,
            kind,
            propertyId: unit?.id ?? null,
            unit: unit?.code ?? input.deal!.unit!.trim(),
            project: unit?.project ?? input.deal!.project ?? lead.project,
            developer: unit?.developer ?? input.deal!.developer ?? lead.developer,
            value,
            listPrice: unit?.price ?? null,
            expiresOn: kind === 'RESERVATION' ? addDays(businessDay(now), rules.reservationDays) : null,
          })
          .returning();
        dealId = deal.id;
        planMissing = !(await this.plans.forNewDeal(tx, a, deal, input.deal!.plan ?? null));
        for (const [i, id] of ids.entries()) {
          await tx.update(attachments).set({ ownerType: 'deal', ownerId: deal.id, pageNo: i + 1 }).where(eq(attachments.id, id));
        }
        await logEvent(tx, {
          companyId: a.companyId,
          leadId,
          type: 'DEAL_CREATED',
          actorUserId: a.userId,
          data: { dealId: deal.id, kind: deal.kind, value: deal.value, unit: deal.unit, sentTo: 'FINANCE', ...(gap !== null ? { listPrice: deal.listPrice, percent: gap } : {}), ...(deal.expiresOn ? { expiresOn: deal.expiresOn } : {}) },
        });
      }
      return { lead: updated, previousSeq: lead.clockSeq, clockWasRunning, action, remindAt, dealId, planMissing };
    });

    if (out.clockWasRunning) await this.clock.cancelExpiry(leadId, out.previousSeq);
    if (out.remindAt) await this.clock.scheduleCallback(leadId, out.lead.clockSeq, out.action.id, out.remindAt);
    // Said once, on the attempt that reaches the limit, not on every one after it.
    if (out.lead.notReachableCount === NOT_REACHABLE_LIMIT) await this.offerRecycle(out.lead, a);
    if (out.dealId) await this.notifyDeal(out.lead, out.dealId, a);
    if (out.dealId && out.planMissing) await this.plans.askOperations(a, out.dealId, 'PLAN_NEEDED');
    return { ok: true, dealId: out.dealId };
  }

  /** Enough attempts without an answer: tell the managers of this lead that it can go to someone else. */
  private async offerRecycle(lead: LeadRow, a: CompanyActor) {
    const info = await this.assignment.leadInfo(this.db, lead);
    await this.notify.send(
      [lead.teamLeaderId, lead.salesManagerId].filter((x): x is string => !!x && x !== a.userId),
      {
        companyId: a.companyId,
        type: 'NOT_REACHABLE_LIMIT',
        title: `Not reachable ${lead.notReachableCount} times: ${info.client}`,
        body: `${a.name} has tried ${lead.notReachableCount} times. You can recycle it to another salesman.`,
        leadId: lead.id,
        data: { ...info, holder: a.name, n: lead.notReachableCount },
      },
    );
  }

  private async notifyDeal(lead: LeadRow, dealId: string, a: CompanyActor) {
    const finance = await this.org.desk(a.companyId, 'FINANCE');
    const label = await this.assignment.leadLabel(this.db, lead);
    const info = await this.assignment.leadInfo(this.db, lead);
    const kind = lead.status === 'DONE_DEAL' ? 'Done deal' : 'Reservation';
    await this.notify.send(
      [...finance, lead.teamLeaderId, lead.salesManagerId].filter((x): x is string => !!x),
      {
        companyId: a.companyId,
        type: 'DEAL_CREATED',
        title: `${kind} by ${a.name}`,
        body: `${label}. Contract pages attached and sent to Finance.`,
        leadId: lead.id,
        data: { ...info, dealId, kind: lead.status, by: a.name },
      },
    );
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

  /** Salesmen in the company with their team, for operations' "send to the same salesman". */
  async salesmenOfClient(companyId: string, clientId: string) {
    return this.db
      .selectDistinct({ id: users.id, name: users.name })
      .from(leads)
      .innerJoin(users, eq(users.id, leads.salesmanId))
      .innerJoin(memberships, and(eq(memberships.userId, users.id), eq(memberships.companyId, companyId)))
      .where(and(eq(leads.clientId, clientId), isNotNull(leads.salesmanId)));
  }
}

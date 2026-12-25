import { ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, eq, gte, inArray, isNotNull, ne, sql } from 'drizzle-orm';
import {
  EMPTY_COUNTS,
  LEAD_STATUSES,
  addCounts,
  averageResponseMinutes,
  sumTargets,
  weekStart,
  type Dashboard,
  type GroupCompany,
  type LeadAction,
  type LeadSource,
  type LeadStatus,
  type PerformanceCounts,
  type PerformanceRow,
  type Target,
} from '@nova/shared';
import { DB } from '../common/tokens';
import type { Db, DbOrTx } from '../database/db';
import { companies, deals, leadActions, leads, performanceDaily } from '../database/schema';
import { businessDay } from '../common/time';
import { hasRole, isCompanyWide, unitsWithRole, type Actor } from '../auth/actor';
import type { CompanyActor } from '../auth/decorators';
import { OrgService, type PlacedMember } from '../org/org.service';
import { notReplaced } from '../deals/replaced';
import { SettingsService } from '../settings/settings.service';
import { CampaignsService } from '../campaigns/campaigns.service';
import { selectLeadSummaries } from '../leads/lead-query';
import { ACTION_COLUMN } from './columns';

type ScopeKind = 'SALESMAN' | 'TEAM' | 'SALES_UNIT' | 'COMPANY';

interface Group {
  id: string;
  name: string;
  kind: ScopeKind;
  members: string[];
}

/**
 * Performance comes from actions taken in the system. Each action bumps one counter for that
 * salesman and day; team, unit and company numbers are sums of those rows, so dashboards stay fast.
 */
@Injectable()
export class PerformanceService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly org: OrgService,
    private readonly settings: SettingsService,
    private readonly campaigns: CampaignsService,
  ) {}

  async recordAction(
    tx: DbOrTx,
    e: {
      companyId: string;
      userId: string;
      leadId: string;
      /** The action row just written, left out when looking for repeats. */
      actionId: string;
      action: LeadAction;
      responseSeconds: number | null;
      at: Date;
    },
  ) {
    const col = ACTION_COLUMN[e.action];
    const day = businessDay(e.at);
    const first = e.responseSeconds !== null ? 1 : 0;
    const secs = e.responseSeconds ?? 0;
    // Targets count clients, not clicks: one lead counts once per outcome per day, and a meeting
    // once per week. Repeating the same action on the same lead adds nothing.
    const repeat = await this.alreadyCounted(tx, e, day);
    const bump = repeat ? 0 : 1;
    await tx
      .insert(performanceDaily)
      .values({
        companyId: e.companyId,
        userId: e.userId,
        day,
        [keyOf(col.name)]: bump,
        firstActions: first,
        responseSecondsTotal: secs,
      } as typeof performanceDaily.$inferInsert)
      .onConflictDoUpdate({
        target: [performanceDaily.companyId, performanceDaily.userId, performanceDaily.day],
        set: {
          [keyOf(col.name)]: sql`${col} + ${bump}`,
          firstActions: sql`${performanceDaily.firstActions} + ${first}`,
          responseSecondsTotal: sql`${performanceDaily.responseSecondsTotal} + ${secs}`,
        },
      });
  }

  private async alreadyCounted(
    tx: DbOrTx,
    e: { userId: string; leadId: string; actionId: string; action: LeadAction; at: Date },
    day: string,
  ) {
    const since = new Date(e.at.getTime() - 8 * 86_400_000);
    const prior = await tx
      .select({ at: leadActions.createdAt })
      .from(leadActions)
      .where(
        and(
          eq(leadActions.leadId, e.leadId),
          eq(leadActions.userId, e.userId),
          eq(leadActions.action, e.action),
          ne(leadActions.id, e.actionId),
          gte(leadActions.createdAt, since),
        ),
      );
    if (e.action === 'MEETING') {
      const week = weekStart(day);
      return prior.some((p) => weekStart(businessDay(p.at)) === week);
    }
    return prior.some((p) => businessDay(p.at) === day);
  }

  // ---------- dashboards ----------

  async mine(a: CompanyActor): Promise<PerformanceRow & { teamRank: number | null; teamSize: number }> {
    const pos = await this.org.position(a.companyId, a.userId);
    const groups: Group[] = [{ id: a.userId, name: a.name, kind: 'SALESMAN', members: [a.userId] }];
    const [row] = await this.rows(a.companyId, groups);
    let teamRank: number | null = null;
    let teamSize = 0;
    if (pos?.teamId) {
      const mates = await this.org.membersOf(a.companyId, [pos.teamId], ['SALESMAN']);
      const mateRows = await this.rows(
        a.companyId,
        mates.map((m) => ({ id: m.userId, name: m.name, kind: 'SALESMAN' as const, members: [m.userId] })),
      );
      mateRows.sort((x, y) => score(y) - score(x));
      teamSize = mateRows.length;
      const idx = mateRows.findIndex((r) => r.id === a.userId);
      teamRank = idx >= 0 ? idx + 1 : null;
    }
    return { ...row, teamRank, teamSize };
  }

  async dashboard(a: CompanyActor, scope: 'TEAM' | 'SALES_UNIT' | 'COMPANY', id?: string): Promise<Dashboard> {
    const companyId = a.companyId;
    let groups: Group[];
    let scopeName: string;
    let scopeId: string;
    let leadFilter;
    let dealFilter;

    if (scope === 'TEAM') {
      const teamId = id ?? unitsWithRole(a, 'TEAM_LEADER')[0];
      const team = teamId ? await this.org.unit(companyId, teamId) : null;
      if (!team || team.kind !== 'TEAM') throw new NotFoundException('Team not found');
      const mine = unitsWithRole(a, 'TEAM_LEADER').includes(team.id) || unitsWithRole(a, 'SALES_MANAGER').includes(team.parentId ?? '');
      if (!mine && !isCompanyWide(a)) throw new ForbiddenException();
      const salesmen = await this.org.membersOf(companyId, [team.id], ['SALESMAN']);
      groups = salesmen.map((m) => ({ id: m.userId, name: m.name, kind: 'SALESMAN', members: [m.userId] }));
      scopeName = team.name;
      scopeId = team.id;
      leadFilter = eq(leads.teamId, team.id);
      dealFilter = eq(deals.teamId, team.id);
    } else if (scope === 'SALES_UNIT') {
      const unitId = id ?? unitsWithRole(a, 'SALES_MANAGER')[0];
      const unit = unitId ? await this.org.unit(companyId, unitId) : null;
      if (!unit || unit.kind !== 'SALES_UNIT') throw new NotFoundException('Sales unit not found');
      if (!unitsWithRole(a, 'SALES_MANAGER').includes(unit.id) && !isCompanyWide(a)) throw new ForbiddenException();
      const teams = await this.org.childUnits(companyId, unit.id, 'TEAM');
      const salesmen = await this.org.membersOf(companyId, teams.map((t) => t.id), ['SALESMAN']);
      groups = teams.map((t) => ({
        id: t.id,
        name: t.name,
        kind: 'TEAM',
        members: salesmen.filter((s) => s.orgUnitId === t.id).map((s) => s.userId),
      }));
      scopeName = unit.name;
      scopeId = unit.id;
      leadFilter = eq(leads.salesUnitId, unit.id);
      dealFilter = eq(deals.salesUnitId, unit.id);
    } else {
      if (!hasRole(a, 'CEO', 'GM', 'DIRECTOR')) throw new ForbiddenException();
      const units = await this.org.unitsOfKind(companyId, 'SALES_UNIT');
      const allTeams = await this.org.unitsOfKind(companyId, 'TEAM');
      const salesmen = await this.org.membersByRole(companyId, ['SALESMAN']);
      const sms = await this.org.membersByRole(companyId, ['SALES_MANAGER']);
      groups = units.map((u) => {
        const teamIds = allTeams.filter((t) => t.parentId === u.id).map((t) => t.id);
        const head = sms.find((s) => s.orgUnitId === u.id);
        return {
          id: u.id,
          name: head ? `${u.name} · ${head.name}` : u.name,
          kind: 'SALES_UNIT',
          members: salesmen.filter((s) => teamIds.includes(s.orgUnitId)).map((s) => s.userId),
        };
      });
      const [c] = await this.db.select().from(companies).where(eq(companies.id, companyId));
      scopeName = c?.name ?? 'Company';
      scopeId = companyId;
      leadFilter = undefined;
      dealFilter = undefined;
    }

    const rows = await this.rows(companyId, groups);
    const allMembers = [...new Set(groups.flatMap((g) => g.members))];
    const [totals] = await this.rows(companyId, [{ id: scopeId, name: scopeName, kind: scope, members: allMembers }]);
    // Overdue counts every lead in scope, including those still with a team leader or sales manager.
    const [{ n }] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(leads)
      .where(and(eq(leads.companyId, companyId), isNotNull(leads.clockExpiredAt), isNotNull(leads.clockDeadline), leadFilter));
    totals.overdue = n;
    return {
      scope: { kind: scope, id: scopeId, name: scopeName },
      totals,
      rows,
      ...(await this.leadInsights(companyId, leadFilter, dealFilter)),
    };
  }

  /** CEO view: every company side by side. */
  async group(a: Actor) {
    if (a.groupRole !== 'CEO') throw new ForbiddenException();
    const cs = await this.db.select().from(companies).orderBy(asc(companies.name));
    const out: Array<PerformanceRow & { deals: Dashboard['deals']; leadsThisMonth: number; bestCampaign: GroupCompany['bestCampaign']; salesmen: number }> = [];
    const best = await this.campaigns.best(cs.map((c) => c.id), businessDay().slice(0, 8) + '01');
    for (const c of cs) {
      const salesmen = await this.org.membersByRole(c.id, ['SALESMAN']);
      const [row] = await this.rows(c.id, [
        { id: c.id, name: c.name, kind: 'COMPANY', members: salesmen.map((s) => s.userId) },
      ]);
      const insights = await this.leadInsights(c.id, undefined, undefined);
      out.push({
        ...row,
        deals: insights.deals,
        leadsThisMonth: Object.values(insights.funnel).reduce((s, n) => s + n, 0),
        bestCampaign: best.get(c.id) ?? null,
        salesmen: salesmen.length,
      });
    }
    // Companies with a sales team first; the rest of the group follows by name.
    return out.sort((x, y) => Number(y.salesmen > 0) - Number(x.salesmen > 0)).map(({ salesmen: _, ...r }) => r);
  }

  // ---------- internals ----------

  private async rows(companyId: string, groups: Group[]): Promise<PerformanceRow[]> {
    const users = [...new Set(groups.flatMap((g) => g.members))];
    const today = businessDay();
    const week = weekStart(today);
    const month = today.slice(0, 8) + '01';
    const from = week < month ? week : month;

    const perf = users.length
      ? await this.db
          .select()
          .from(performanceDaily)
          .where(
            and(
              eq(performanceDaily.companyId, companyId),
              inArray(performanceDaily.userId, users),
              gte(performanceDaily.day, from),
            ),
          )
      : [];
    const targets = await this.settings.targetsFor(companyId, users);
    const load = users.length
      ? await this.db
          .select({
            u: leads.holderUserId,
            open: sql<number>`count(*) filter (where ${leads.kind} = 'FRESH' and ${leads.status} = 'NEW')::int`,
            overdue: sql<number>`count(*) filter (where ${leads.clockExpiredAt} is not null and ${leads.clockDeadline} is not null)::int`,
          })
          .from(leads)
          .where(and(eq(leads.companyId, companyId), inArray(leads.holderUserId, users)))
          .groupBy(leads.holderUserId)
      : [];

    return groups.map((g) => {
      const set = new Set(g.members);
      let t = { ...EMPTY_COUNTS };
      let w = { ...EMPTY_COUNTS };
      let m = { ...EMPTY_COUNTS };
      for (const p of perf) {
        if (!set.has(p.userId)) continue;
        const c = toCounts(p);
        if (p.day === today) t = addCounts(t, c);
        if (p.day >= week) w = addCounts(w, c);
        if (p.day >= month) m = addCounts(m, c);
      }
      const target: Target = sumTargets(g.members.map((u) => targets.get(u)!).filter(Boolean));
      const l = load.filter((x) => x.u && set.has(x.u));
      return {
        id: g.id,
        name: g.name,
        kind: g.kind,
        headcount: g.members.length,
        today: t,
        week: w,
        month: m,
        target,
        openFresh: l.reduce((s, x) => s + x.open, 0),
        overdue: l.reduce((s, x) => s + x.overdue, 0),
        avgResponseMinutes: averageResponseMinutes(m),
      };
    });
  }

  private async leadInsights(companyId: string, leadFilter: ReturnType<typeof eq> | undefined, dealFilter: ReturnType<typeof eq> | undefined) {
    const month = businessDay().slice(0, 8) + '01';
    const monthStart = new Date(month + 'T00:00:00Z');
    const base = and(eq(leads.companyId, companyId), gte(leads.createdAt, monthStart), leadFilter);
    const funnelRows = await this.db
      .select({ s: leads.status, n: sql<number>`count(*)::int` })
      .from(leads)
      .where(base)
      .groupBy(leads.status);
    const funnel = Object.fromEntries(LEAD_STATUSES.map((s) => [s, 0])) as Record<LeadStatus, number>;
    for (const r of funnelRows) funnel[r.s] = r.n;

    const bySource = await this.db
      .select({
        source: leads.source,
        leads: sql<number>`count(*)::int`,
        interested: sql<number>`count(*) filter (where ${leads.status} in ('INTERESTED','MEETING','RESERVATION','DONE_DEAL'))::int`,
        deals: sql<number>`count(*) filter (where ${leads.status} in ('RESERVATION','DONE_DEAL'))::int`,
      })
      .from(leads)
      .where(base)
      .groupBy(leads.source);

    const overdueLeads = await selectLeadSummaries(
      this.db,
      and(eq(leads.companyId, companyId), isNotNull(leads.clockExpiredAt), isNotNull(leads.clockDeadline), leadFilter),
      { orderBy: asc(leads.clockDeadline), limit: 10 },
    );

    const [d] = await this.db
      .select({
        reservations: sql<number>`count(*) filter (where ${deals.kind} = 'RESERVATION')::int`,
        doneDeals: sql<number>`count(*) filter (where ${deals.kind} = 'DONE_DEAL')::int`,
        value: sql<number>`coalesce(sum(${deals.value}) filter (where ${deals.kind} = 'DONE_DEAL'), 0)::bigint`,
      })
      .from(deals)
      .where(and(eq(deals.companyId, companyId), gte(deals.createdAt, monthStart), dealFilter, notReplaced()));

    return {
      funnel,
      bySource: bySource as Array<{ source: LeadSource; leads: number; interested: number; deals: number }>,
      overdueLeads,
      deals: { reservations: d.reservations, doneDeals: d.doneDeals, value: Number(d.value) },
    };
  }

  /** Members placed under a unit, for drill-downs. */
  membersOf(companyId: string, unitIds: string[]): Promise<PlacedMember[]> {
    return this.org.membersOf(companyId, unitIds, ['SALESMAN']);
  }
}

function keyOf(column: string): keyof PerformanceCounts {
  return column.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase()) as keyof PerformanceCounts;
}

function toCounts(p: typeof performanceDaily.$inferSelect): PerformanceCounts {
  return {
    callBack: p.callBack,
    interested: p.interested,
    meeting: p.meeting,
    notInterested: p.notInterested,
    notReachable: p.notReachable,
    reservation: p.reservation,
    doneDeal: p.doneDeal,
    firstActions: p.firstActions,
    responseSecondsTotal: p.responseSecondsTotal,
  };
}

/** Ranking inside a team: deals weigh most, then meetings, then interested. */
function score(r: PerformanceRow) {
  return r.month.doneDeal * 100 + r.month.reservation * 50 + r.week.meeting * 5 + r.today.interested;
}

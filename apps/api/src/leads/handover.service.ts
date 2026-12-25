import { Injectable, OnModuleInit } from '@nestjs/common';
import { and, asc, eq, ne, notInArray, type SQL } from 'drizzle-orm';
import type { HandoverChoice, HandoverPlan, LeadStage, PersonRef } from '@nova/shared';
import type { DbOrTx, Tx } from '../database/db';
import { leads, users } from '../database/schema';
import { ClockService } from '../clock/clock.service';
import { NotificationsService } from '../notifications/notifications.service';
import { OrgService } from '../org/org.service';
import { nothingAfter, type AfterCommit, type Leaving, type LeavingHandler } from '../org/leaving';
import { AssignmentService, type AssignResult } from './assignment.service';

type LeadRow = typeof leads.$inferSelect;
interface Takers {
  manager: PersonRef | null;
  team: PersonRef[];
}

/**
 * Passes on the open leads of someone whose login or place is turned off, so no client is left with a person who
 * can't sign in. A salesman's go to the team leader or to the rest of the team; a team leader's to the sales manager
 * or the team's salesmen; a sales manager's to the unit's team leaders. New leads waiting in Operations stay in the
 * queue, which all of Operations works.
 */
@Injectable()
export class HandoverService implements LeavingHandler, OnModuleInit {
  constructor(
    private readonly org: OrgService,
    private readonly assignment: AssignmentService,
    private readonly clock: ClockService,
    private readonly notify: NotificationsService,
  ) {}

  onModuleInit() {
    this.org.onLeaving(this);
  }

  async plan(db: DbOrTx, who: Leaving): Promise<HandoverPlan> {
    const open = await db.select().from(leads).where(this.held(who));
    const takers = this.takersOf(db, who.userId);
    let manager: PersonRef | null = null;
    const team = new Set<string>();
    for (const l of open) {
      const t = await takers(l);
      manager ??= t.manager;
      for (const p of t.team) team.add(p.id);
    }
    return { openLeads: open.length, manager, teammates: team.size };
  }

  async handOver(tx: Tx, who: Leaving, choice: HandoverChoice, byUserId: string): Promise<AfterCommit> {
    const open = await tx.select().from(leads).where(this.held(who)).orderBy(asc(leads.assignedAt), asc(leads.id)).for('update');
    if (!open.length) return nothingAfter;
    const takers = this.takersOf(tx, who.userId);
    const load = new Map<string, number>();
    const moved: AssignResult[] = [];
    for (const lead of open) {
      const t = await takers(lead);
      const manager = t.manager ? [t.manager] : [];
      // The choice first, then the other one: a team leader with no team, or a team with no leader.
      const pool = (choice === 'MANAGER' ? [manager, t.team] : [t.team, manager]).find((x) => x.length);
      if (!pool) continue; // Nobody can take it. It stays put, and a manager can still move it by hand.
      const fresh = pool.filter((p) => !load.has(p.id)).map((p) => p.id);
      for (const [id, n] of await this.assignment.openLoad(tx, lead.companyId, fresh)) load.set(id, n);
      const to = pool.reduce((best, p) => (load.get(p.id)! < load.get(best.id)! ? p : best));
      moved.push(
        await this.assignment.assign(tx, lead, to.id, {
          // Not reachable starts again as New with someone else; every other lead keeps where it got to.
          mode: lead.status === 'NOT_REACHABLE' ? 'RECYCLE' : 'MOVE',
          byUserId,
          reason: HANDOVER_REASON,
          // Work already under way keeps its callbacks and meetings. A clock on all of it at once would only
          // raise alarms, so just the leads nobody has called yet are timed.
          timed: lead.status === 'NEW' || lead.status === 'NOT_REACHABLE' ? undefined : false,
        }),
      );
      load.set(to.id, load.get(to.id)! + 1);
    }
    const [leaver] = await tx.select({ name: users.name }).from(users).where(eq(users.id, who.userId));
    return () => this.after(moved, leaver?.name ?? '', byUserId);
  }

  /** After the commit: stop the old clocks, start the new ones, and one alert per person however many leads they got. */
  private async after(moved: AssignResult[], leaver: string, byUserId: string) {
    const got = new Map<string, AssignResult[]>();
    for (const m of moved) {
      await this.clock.cancelExpiry(m.lead.id, m.clock.previousSeq);
      if (m.clock.deadline) await this.clock.scheduleExpiry(m.lead.id, m.clock.seq, m.clock.deadline);
      const key = `${m.lead.companyId}:${m.lead.holderUserId}`;
      got.set(key, [...(got.get(key) ?? []), m]);
    }
    for (const list of got.values()) {
      const { companyId, holderUserId } = list[0].lead;
      await this.notify.send([holderUserId!], {
        companyId,
        type: 'LEADS_HANDED_MANY',
        title: `${list.length} ${list.length === 1 ? 'lead' : 'leads'} from ${leaver}`,
        body: `They are with you now. Open your leads to see what is waiting.`,
        data: { n: list.length, holder: leaver, byUserId },
      });
    }
  }

  /** Open leads this person holds in the sales chain: everywhere, or only through the place they are losing. */
  private held(who: Leaving): SQL {
    const p = who.place;
    return and(
      eq(leads.holderUserId, who.userId),
      ne(leads.stage, 'OPERATIONS'),
      notInArray(leads.status, ['NOT_INTERESTED', 'DONE_DEAL']),
      p ? eq(leads.companyId, p.companyId) : undefined,
      p ? eq(leads.stage, p.role as LeadStage) : undefined,
      p ? eq(p.role === 'SALES_MANAGER' ? leads.salesUnitId : leads.teamId, p.orgUnitId) : undefined,
    )!;
  }

  /** Who could take a lead, by where it sits. Looked up once per team and stage. */
  private takersOf(db: DbOrTx, leaverId: string) {
    const known = new Map<string, Promise<Takers>>();
    return (l: LeadRow): Promise<Takers> => {
      const key = [l.companyId, l.stage, l.teamId, l.salesUnitId].join(':');
      let t = known.get(key);
      if (!t) known.set(key, (t = this.findTakers(db, l, leaverId)));
      return t;
    };
  }

  private async findTakers(db: DbOrTx, l: LeadRow, leaverId: string): Promise<Takers> {
    const c = l.companyId;
    const people = async (unitIds: string[], role: 'SALESMAN' | 'TEAM_LEADER' | 'SALES_MANAGER') => {
      const found = (await this.org.membersOf(c, unitIds, [role], db)).filter((m) => m.userId !== leaverId);
      const out: PersonRef[] = [];
      for (const m of found) {
        // Their main role decides where a lead lands, so someone who also sells elsewhere can't take it here.
        if (!out.some((o) => o.id === m.userId) && (await this.org.position(c, m.userId, db))?.role === role) out.push({ id: m.userId, name: m.name });
      }
      return out;
    };
    const team = l.teamId ? [l.teamId] : [];
    const unit = l.salesUnitId ? [l.salesUnitId] : [];
    if (l.stage === 'SALESMAN') return { manager: (await people(team, 'TEAM_LEADER'))[0] ?? (await people(unit, 'SALES_MANAGER'))[0] ?? null, team: await people(team, 'SALESMAN') };
    if (l.stage === 'TEAM_LEADER') return { manager: (await people(unit, 'SALES_MANAGER'))[0] ?? null, team: await people(team, 'SALESMAN') };
    const teams = l.salesUnitId ? await this.org.childUnits(c, l.salesUnitId, 'TEAM', db) : [];
    return { manager: null, team: await people(teams.map((t) => t.id), 'TEAM_LEADER') };
  }
}

/** Kept in the lead's history as the reason for the move. */
const HANDOVER_REASON = 'The person who had it no longer works these leads';

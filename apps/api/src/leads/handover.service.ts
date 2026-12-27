import { Inject, Injectable, OnModuleInit } from '@nestjs/common';
import { and, asc, eq, inArray, isNotNull, ne, notInArray, sql, type SQL } from 'drizzle-orm';
import type { HandoverChoice, HandoverPlan, LeadStage, PersonRef } from '@nova/shared';
import { DB } from '../common/tokens';
import type { Db, DbOrTx, Tx } from '../database/db';
import { leads, users } from '../database/schema';
import { ClockService } from '../clock/clock.service';
import { NotificationsService } from '../notifications/notifications.service';
import { OrgService } from '../org/org.service';
import { OrgAdminService } from '../org/org-admin.service';
import { nothingAfter, type AfterCommit, type Leaving, type LeavingHandler } from '../org/leaving';
import { AssignmentService, type AssignResult } from './assignment.service';

type LeadRow = typeof leads.$inferSelect;
type Taker = PersonRef & { role: 'SALESMAN' | 'TEAM_LEADER' | 'SALES_MANAGER' };
interface Takers {
  manager: Taker | null;
  team: Taker[];
}
type Returned = Awaited<ReturnType<AssignmentService['toOperations']>>;

/**
 * Passes on the open leads of someone whose login or place is turned off, so no client is left with a person who
 * can't sign in. A salesman's go to the team leader or to the rest of the team; a team leader's to the sales manager
 * or the team's salesmen; a sales manager's to the unit's team leaders. With nobody to take them they go back to
 * Operations, and the GM and the CEO are told. New leads waiting in Operations stay in the
 * queue, which all of Operations works.
 */
@Injectable()
export class HandoverService implements LeavingHandler, OnModuleInit {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly org: OrgService,
    private readonly orgAdmin: OrgAdminService,
    private readonly assignment: AssignmentService,
    private readonly clock: ClockService,
    private readonly notify: NotificationsService,
  ) {}

  onModuleInit() {
    this.orgAdmin.onLeaving(this);
  }

  async plan(db: DbOrTx, who: Leaving): Promise<HandoverPlan> {
    const open = await db.select().from(leads).where(this.held(who));
    const takers = this.takersOf(db, who.userId);
    let manager = null as Taker | null;
    const team = new Set<string>();
    for (const l of open) {
      const t = await takers(l);
      manager ??= t.manager;
      for (const p of t.team) team.add(p.id);
    }
    return { openLeads: open.length, manager: manager && { id: manager.id, name: manager.name }, teammates: team.size };
  }

  async handOver(tx: Tx, who: Leaving, choice: HandoverChoice, byUserId: string | null): Promise<AfterCommit> {
    const open = await tx.select().from(leads).where(this.held(who)).orderBy(asc(leads.assignedAt), asc(leads.id)).for('update');
    return this.pass(tx, open, who.userId, choice, byUserId);
  }

  private async pass(tx: Tx, open: LeadRow[], leaverId: string, choice: HandoverChoice, byUserId: string | null): Promise<AfterCommit> {
    if (!open.length) return nothingAfter;
    const takers = this.takersOf(tx, leaverId);
    const load = new Map<string, number>();
    const moved: AssignResult[] = [];
    const left: Returned[] = [];
    for (const lead of open) {
      const t = await takers(lead);
      const manager = t.manager ? [t.manager] : [];
      // The choice first, then the other one: a team leader with no team, or a team with no leader.
      const pool = (choice === 'MANAGER' ? [manager, t.team] : [t.team, manager]).find((x) => x.length);
      if (!pool) {
        left.push(await this.assignment.toOperations(tx, lead, { userId: byUserId, reason: HANDOVER_REASON }));
        continue;
      }
      const fresh = pool.filter((p) => !load.has(p.id)).map((p) => p.id);
      for (const [id, n] of await this.assignment.openLoad(tx, lead.companyId, fresh)) load.set(id, n);
      const to = pool.reduce((best, p) => (load.get(p.id)! < load.get(best.id)! ? p : best));
      moved.push(
        await this.assignment.assign(tx, lead, to.id, {
          // Not reachable starts again as New with someone else; every other lead keeps where it got to.
          mode: lead.status === 'NOT_REACHABLE' ? 'RECYCLE' : 'MOVE',
          byUserId,
          as: to.role,
          reason: HANDOVER_REASON,
          // Work already under way keeps its callbacks and meetings. A clock on all of it at once would only
          // raise alarms, so just the leads nobody has called yet are timed.
          timed: lead.status === 'NEW' || lead.status === 'NOT_REACHABLE' ? undefined : false,
        }),
      );
      load.set(to.id, load.get(to.id)! + 1);
    }
    const [leaver] = await tx.select({ name: users.name }).from(users).where(eq(users.id, leaverId));
    return () => this.after(moved, left, leaver?.name ?? '', byUserId);
  }

  /**
   * A lead that is open again, such as after its deal was cancelled, while whoever had it no longer works here: it goes to
   * their team leader or team, or back to Operations. Nothing happens while they still work.
   */
  async rescue(tx: Tx, lead: LeadRow, byUserId: string | null): Promise<AfterCommit> {
    if (!lead.holderUserId || lead.stage === 'OPERATIONS') return nothingAfter;
    if ((await this.org.position(lead.companyId, lead.holderUserId, tx, lead.stage))?.role === lead.stage) return nothingAfter;
    return this.pass(tx, [lead], lead.holderUserId, 'MANAGER', byUserId);
  }

  /**
   * The safety net: an open lead whose holder can't work it any more, whatever the reason, goes to someone who can. Moves
   * and departures hand leads over themselves, so this normally finds nothing.
   */
  async sweep(): Promise<number> {
    const stranded = await this.db
      .select({ id: leads.id, companyId: leads.companyId, holderId: leads.holderUserId })
      .from(leads)
      .where(
        and(
          ne(leads.stage, 'OPERATIONS'),
          isNotNull(leads.holderUserId),
          notInArray(leads.status, ['NOT_INTERESTED', 'DONE_DEAL']),
          sql`not exists (select 1 from memberships m join users u on u.id = m.user_id and u.is_active where m.user_id = ${leads.holderUserId} and m.company_id = ${leads.companyId} and m.is_active and m.role::text = ${leads.stage}::text)`,
        ),
      )
      .orderBy(asc(leads.assignedAt))
      .limit(200);
    // By person, so whoever takes over gets one alert however many there are.
    for (const key of new Set(stranded.map((l) => `${l.companyId}:${l.holderId}`))) {
      const ids = stranded.filter((l) => `${l.companyId}:${l.holderId}` === key).map((l) => l.id);
      const holderId = key.split(':')[1];
      const after = await this.db.transaction(async (tx) => {
        const open = await tx.select().from(leads).where(and(inArray(leads.id, ids), eq(leads.holderUserId, holderId))).orderBy(asc(leads.id)).for('update');
        return this.pass(tx, open, holderId, 'MANAGER', null);
      });
      await after();
    }
    return stranded.length;
  }

  /** After the commit: stop the old clocks, start the new ones, and one alert per person however many leads they got. */
  private async after(moved: AssignResult[], left: Returned[], leaver: string, byUserId: string | null) {
    for (const x of left) {
      await this.clock.cancelExpiry(x.lead.id, x.clock.previousSeq);
      if (x.clock.deadline) await this.clock.scheduleExpiry(x.lead.id, x.clock.seq, x.clock.deadline);
    }
    for (const companyId of new Set(left.map((x) => x.lead.companyId))) {
      const n = left.filter((x) => x.lead.companyId === companyId).length;
      const operations = (await this.org.membersByRole(companyId, ['OPERATIONS'])).map((m) => m.userId);
      await this.notify.send([...operations, ...(await this.org.desk(companyId, 'GM')), ...(await this.org.ceoIds())], {
        companyId,
        type: 'LEADS_LEFT',
        title: `${n} ${n === 1 ? 'lead' : 'leads'} from ${leaver} with nobody to take them`,
        body: 'They are back with Operations, waiting to be handed out again.',
        data: { n, holder: leaver, byUserId },
      });
    }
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
    const people = async (unitIds: string[], role: Taker['role']) => {
      const found = (await this.org.membersOf(c, unitIds, [role], db)).filter((m) => m.userId !== leaverId);
      const out: Taker[] = [];
      for (const m of found) {
        // A lead lands in one place of theirs, so someone with the same role in another team too is left out if that is where it would go.
        const pos = await this.org.position(c, m.userId, db, role);
        if (!out.some((o) => o.id === m.userId) && pos?.orgUnitId === m.orgUnitId) out.push({ id: m.userId, name: m.name, role });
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

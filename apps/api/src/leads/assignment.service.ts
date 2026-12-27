import { BadRequestException, Injectable } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import { meetingRemindAt, type AssignmentMode, type LeadStage, type Role } from '@nova/shared';
import type { DbOrTx } from '../database/db';
import { clients, leadAssignments, leads } from '../database/schema';
import { OrgService } from '../org/org.service';
import { SettingsService } from '../settings/settings.service';
import { minutesFromNow } from '../common/time';
import { logEvent } from './events';

type LeadRow = typeof leads.$inferSelect;

export interface AssignResult {
  lead: LeadRow;
  fromUserId: string | null;
  /** Schedule these after the transaction commits. */
  clock: { seq: number; deadline: Date | null; previousSeq: number };
}

const STAGE_FOR_ROLE: Partial<Record<string, LeadStage>> = {
  SALES_MANAGER: 'SALES_MANAGER',
  TEAM_LEADER: 'TEAM_LEADER',
  SALESMAN: 'SALESMAN',
};

export const EVENT_FOR_MODE: Record<AssignmentMode, 'ASSIGNED' | 'MOVED' | 'AUTO_SWITCHED' | 'RECYCLED'> = {
  ROUTE: 'ASSIGNED',
  MOVE: 'MOVED',
  AUTO_SWITCH: 'AUTO_SWITCHED',
  RECYCLE: 'RECYCLED',
};

/** When to remind about the callback or the meeting a lead already has. */
function remindAt(l: LeadRow, now: Date): Date | null {
  if (l.status === 'CALL_BACK') return l.callbackAt;
  return l.status === 'MEETING' && l.meetingAt ? meetingRemindAt(l.meetingAt, now) : null;
}

/**
 * Hands a lead to someone. The target's role decides the stage; their place in the org chart
 * fills in the team, team leader, sales unit and sales manager. Every hand-off restarts the clock
 * for the new holder and is written to the history.
 */
@Injectable()
export class AssignmentService {
  constructor(
    private readonly org: OrgService,
    private readonly settings: SettingsService,
  ) {}

  async assign(
    tx: DbOrTx,
    lead: LeadRow,
    toUserId: string,
    opts: {
      mode: AssignmentMode;
      byUserId: string | null;
      reason?: string | null;
      autoSwitchLevel?: number;
      /** False: no clock for the new holder, for work already under way that is handed over in bulk. */
      timed?: boolean;
      /** The role they take it in, for someone who holds two: a team leader who also sells. */
      as?: Role;
    },
  ): Promise<AssignResult> {
    const pos = await this.org.position(lead.companyId, toUserId, tx, opts.as);
    const stage = pos && STAGE_FOR_ROLE[pos.role];
    if (!pos || !stage) throw new BadRequestException('Leads can only go to a sales manager, team leader or salesman');
    if (toUserId === lead.holderUserId) throw new BadRequestException('This person already holds the lead');

    const rules = await this.settings.rules(lead.companyId, tx);
    const timed = opts.timed ?? (lead.kind === 'FRESH' || rules.coldCallsUseClock);
    const now = new Date();
    const deadline = timed ? minutesFromNow(rules.clockMinutes, now) : null;
    const seq = lead.clockSeq + 1;

    const [updated] = await tx
      .update(leads)
      .set({
        stage,
        holderUserId: toUserId,
        salesUnitId: pos.salesUnitId,
        salesManagerId: pos.salesManagerId,
        teamId: stage === 'SALES_MANAGER' ? null : pos.teamId,
        teamLeaderId: stage === 'SALES_MANAGER' ? null : pos.teamLeaderId,
        salesmanId: stage === 'SALESMAN' ? toUserId : null,
        assignedAt: now,
        clockDeadline: deadline,
        clockSeq: seq,
        clockExpiredAt: null,
        firstActionAt: null,
        autoSwitchLevel: opts.mode === 'AUTO_SWITCH' ? (opts.autoSwitchLevel ?? lead.autoSwitchLevel) : 0,
        status: opts.mode === 'RECYCLE' ? 'NEW' : lead.status,
        callbackAt: opts.mode === 'RECYCLE' ? null : lead.callbackAt,
        autoSwitchDueAt: null,
        notReachableCount: 0,
        ...(lead.stage === 'OPERATIONS' ? { callbackRemindAt: remindAt(lead, now) } : {}),
        ...(opts.mode === 'RECYCLE' ? { callbackRemindAt: null, callbackMissAt: null, meetingAt: null, meetingPlace: null, lostReason: null } : {}),
        updatedAt: now,
      })
      .where(eq(leads.id, lead.id))
      .returning();

    await tx.insert(leadAssignments).values({
      companyId: lead.companyId,
      leadId: lead.id,
      fromUserId: lead.holderUserId,
      toUserId,
      stage,
      mode: opts.mode,
      byUserId: opts.byUserId,
      reason: opts.reason ?? null,
    });
    await logEvent(tx, {
      companyId: lead.companyId,
      leadId: lead.id,
      type: EVENT_FOR_MODE[opts.mode],
      actorUserId: opts.byUserId,
      data: {
        fromUserId: lead.holderUserId,
        toUserId,
        stage,
        reason: opts.reason ?? null,
        level: opts.mode === 'AUTO_SWITCH' ? opts.autoSwitchLevel : undefined,
        clockMinutes: timed ? rules.clockMinutes : null,
      },
    });
    return { lead: updated, fromUserId: lead.holderUserId, clock: { seq, deadline, previousSeq: lead.clockSeq } };
  }

  /**
   * Nobody in the sales chain can take it: back to the Operations queue, which all of Operations works, to be handed out
   * again. A Not reachable lead starts over as New, like any other time it changes hands.
   */
  async toOperations(tx: DbOrTx, lead: LeadRow, by: { userId: string | null; reason: string }) {
    const rules = await this.settings.rules(lead.companyId, tx);
    const status = lead.status === 'NOT_REACHABLE' ? 'NEW' : lead.status;
    const now = new Date();
    const deadline = status === 'NEW' && (lead.kind === 'FRESH' || rules.coldCallsUseClock) ? minutesFromNow(rules.clockMinutes, now) : null;
    const [updated] = await tx
      .update(leads)
      .set({
        stage: 'OPERATIONS',
        status,
        holderUserId: null,
        salesUnitId: null,
        salesManagerId: null,
        teamId: null,
        teamLeaderId: null,
        salesmanId: null,
        assignedAt: now,
        clockDeadline: deadline,
        clockSeq: lead.clockSeq + 1,
        clockExpiredAt: null,
        firstActionAt: null,
        autoSwitchLevel: 0,
        autoSwitchDueAt: null,
        notReachableCount: 0,
        // Nobody is there to remind. The callback or the meeting is picked up again by whoever gets the lead.
        callbackRemindAt: null,
        callbackMissAt: null,
        updatedAt: now,
      })
      .where(eq(leads.id, lead.id))
      .returning();
    await logEvent(tx, { companyId: lead.companyId, leadId: lead.id, type: 'BACK_TO_OPERATIONS', actorUserId: by.userId, data: { fromUserId: lead.holderUserId, reason: by.reason } });
    return { lead: updated, clock: { seq: updated.clockSeq, deadline, previousSeq: lead.clockSeq } };
  }

  /** Open fresh leads waiting on each person's first action. Used to pick the least loaded. */
  async openLoad(tx: DbOrTx, companyId: string, userIds: string[]): Promise<Map<string, number>> {
    const out = new Map(userIds.map((u) => [u, 0]));
    if (!userIds.length) return out;
    const rows = await tx
      .select({ u: leads.holderUserId, n: sql<number>`count(*)::int` })
      .from(leads)
      .where(
        sql`${leads.companyId} = ${companyId} and ${leads.holderUserId} in ${userIds} and ${leads.kind} = 'FRESH' and ${leads.status} not in ('NOT_INTERESTED','DONE_DEAL')`,
      )
      .groupBy(leads.holderUserId);
    for (const r of rows) if (r.u) out.set(r.u, r.n);
    return out;
  }

  /** Short description used in alerts: "Mariam Adel, apartment". */
  async leadLabel(tx: DbOrTx, lead: LeadRow): Promise<string> {
    const i = await this.leadInfo(tx, lead);
    return `${i.client}, ${i.propertyType ? i.propertyType.toLowerCase().replace('_', ' ') : 'request'}`;
  }

  /** The same, as data, so each screen can word the alert in the reader's language. */
  async leadInfo(tx: DbOrTx, lead: LeadRow) {
    const [c] = await tx.select({ name: clients.name }).from(clients).where(eq(clients.id, lead.clientId));
    return { client: c?.name ?? 'Client', propertyType: lead.propertyType };
  }
}

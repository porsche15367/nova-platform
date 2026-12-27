import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, asc, desc, eq, gte, isNotNull, isNull, lt } from 'drizzle-orm';
import { MEETING_MISS_MINUTES, type CompanyRules, type LeadStage, type Role } from '@nova/shared';
import { DB } from '../common/tokens';
import type { Db, Tx } from '../database/db';
import { leadAssignments, leadActions, leadEvents, leads, orgUnits, users } from '../database/schema';
import { awayToday } from '../org/away';
import { OrgService } from '../org/org.service';
import { SettingsService } from '../settings/settings.service';
import { NotificationsService } from '../notifications/notifications.service';
import { ClockService } from '../clock/clock.service';
import { AssignmentService, type AssignResult } from './assignment.service';
import { LeadsService } from './leads.service';
import { logEvent } from './events';

type LeadRow = typeof leads.$inferSelect;

/** Auto-switch steps, in order. Each applies only from certain stages. */
const STEPS: Array<{ level: number; key: keyof CompanyRules['autoSwitch']; from: LeadStage[] }> = [
  { level: 1, key: 'sameTeam', from: ['SALESMAN'] },
  { level: 2, key: 'sameUnit', from: ['SALESMAN', 'TEAM_LEADER'] },
  { level: 3, key: 'otherUnit', from: ['SALESMAN', 'TEAM_LEADER', 'SALES_MANAGER'] },
];

/**
 * What happens when a clock runs out. Called by the worker from delayed jobs.
 * Every method re-checks the lead under a row lock, so a stale or duplicate job does nothing.
 */
@Injectable()
export class EscalationService {
  private readonly log = new Logger('Escalation');

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly org: OrgService,
    private readonly settings: SettingsService,
    private readonly notify: NotificationsService,
    private readonly clock: ClockService,
    private readonly assignment: AssignmentService,
    private readonly leadsService: LeadsService,
  ) {}

  /** The holder took no action in time: alert them and everyone above them, then plan the auto-switch. */
  async expire(leadId: string, seq: number): Promise<'expired' | 'stale'> {
    const res = await this.db.transaction(async (tx) => {
      const [lead] = await tx.select().from(leads).where(eq(leads.id, leadId)).for('update');
      if (!lead || lead.clockSeq !== seq || !lead.clockDeadline || lead.clockExpiredAt) return null;
      if (lead.clockDeadline.getTime() > Date.now() + 1000) return null;
      const now = new Date();
      await tx.update(leads).set({ clockExpiredAt: now, updatedAt: now }).where(eq(leads.id, leadId));
      const rules = await this.settings.rules(lead.companyId, tx);
      const recipients = await this.alertRecipients(tx, lead, rules);
      const context = await this.context(tx, lead);
      await logEvent(tx, {
        companyId: lead.companyId,
        leadId,
        type: 'CLOCK_EXPIRED',
        actorUserId: null,
        data: {
          holderUserId: lead.holderUserId,
          stage: lead.stage,
          minutes: rules.clockMinutes,
          alerted: recipients.map((r) => r.role),
        },
      });
      // Stored with the change; pushed only after commit (below), so a rollback never shows an alert.
      const alerts = await this.notify.record(
        recipients.map((r) => r.userId),
        {
          companyId: lead.companyId,
          type: 'CLOCK_EXPIRED',
          title: `No action in ${rules.clockMinutes} min: ${context.client}`,
          body: `${context.request} is with ${context.holder}${context.team ? `, ${context.team}` : ''}${
            context.salesManager ? `, under ${context.salesManager}` : ''
          }.`,
          leadId,
          data: { ...context, holderUserId: lead.holderUserId, propertyType: lead.propertyType, minutes: rules.clockMinutes, stage: lead.stage, assignedAt: lead.assignedAt?.toISOString() },
        },
        tx,
      );
      const next = await this.nextStep(tx, lead, rules);
      if (next) await tx.update(leads).set({ autoSwitchDueAt: new Date(now.getTime() + next.after * 60_000) }).where(eq(leads.id, leadId));
      return { next, alerts };
    });
    if (!res) return 'stale';
    this.notify.publish(res.alerts);
    if (res.next) await this.clock.scheduleAutoSwitch(leadId, seq, res.next.level, res.next.after);
    return 'expired';
  }

  /** Move a lead that is still untouched to the next person, as the rules say. Logged as automatic. */
  async autoSwitch(leadId: string, seq: number, level: number): Promise<'switched' | 'stale' | 'nobody'> {
    const res = await this.db.transaction(async (tx) => {
      const [lead] = await tx.select().from(leads).where(eq(leads.id, leadId)).for('update');
      if (!lead || lead.clockSeq !== seq || !lead.clockExpiredAt || !lead.clockDeadline) return 'stale' as const;
      const rules = await this.settings.rules(lead.companyId, tx);
      const tried = new Set(
        (await tx.select({ u: leadAssignments.toUserId }).from(leadAssignments).where(eq(leadAssignments.leadId, leadId))).map(
          (r) => r.u,
        ),
      );
      for (const step of STEPS.filter((s) => s.level >= level && s.from.includes(lead.stage))) {
        if (!rules.autoSwitch[step.key].enabled) continue;
        const target = await this.pickTarget(tx, lead, step.level, tried);
        if (!target) continue;
        const r = await this.assignment.assign(tx, lead, target, {
          mode: 'AUTO_SWITCH',
          byUserId: null,
          reason: REASONS[step.level],
          autoSwitchLevel: step.level,
          as: LANDS_ON[step.level],
        });
        return { kind: 'switched' as const, r, previousHolder: lead.holderUserId, chain: await this.alertRecipients(tx, lead, rules) };
      }
      // Nobody left to try: say so in the history and tell the managers, so someone moves it by hand.
      await tx.update(leads).set({ autoSwitchDueAt: null }).where(eq(leads.id, leadId));
      const chain = (await this.alertRecipients(tx, lead, rules)).filter((r) => r.role !== 'HOLDER');
      const context = await this.context(tx, lead);
      await logEvent(tx, {
        companyId: lead.companyId,
        leadId,
        type: 'AUTO_SWITCH_FAILED',
        actorUserId: null,
        data: { holderUserId: lead.holderUserId, stage: lead.stage, level, alerted: chain.map((c) => c.role) },
      });
      const alerts = await this.notify.record(
        chain.map((c) => c.userId),
        {
          companyId: lead.companyId,
          type: 'AUTO_SWITCH_FAILED',
          title: `Couldn't move automatically: ${context.client}`,
          body: `${context.request} is still with ${context.holder} and there is no one else to send it to. Move it by hand.`,
          leadId,
          data: { ...context, stage: lead.stage, propertyType: lead.propertyType },
        },
        tx,
      );
      return { kind: 'nobody' as const, alerts };
    });
    if (res === 'stale') return res;
    if (res.kind === 'nobody') {
      this.notify.publish(res.alerts);
      return 'nobody';
    }
    await this.afterSwitch(res.r, res.chain.map((c) => c.userId));
    return 'switched';
  }

  /** At the callback time, or shortly before a meeting, remind the salesman if that is still the latest action. */
  async callbackDue(leadId: string, actionId: string) {
    const [lead] = await this.db.select().from(leads).where(eq(leads.id, leadId));
    const [latest] = await this.db
      .select({ id: leadActions.id })
      .from(leadActions)
      .where(eq(leadActions.leadId, leadId))
      .orderBy(desc(leadActions.createdAt))
      .limit(1);
    if (!lead || !lead.holderUserId || latest?.id !== actionId) return 'stale';
    if (lead.status === 'MEETING' && lead.meetingAt) return this.meetingDue(lead, actionId);
    if (lead.status !== 'CALL_BACK') return 'stale';
    // Once per callback: the queued job and the sweeper may both get here.
    if (await this.hasEventSince(leadId, 'CALLBACK_DUE', await this.actionTime(actionId))) return 'stale';
    const label = await this.assignment.leadLabel(this.db, lead);
    const info = await this.assignment.leadInfo(this.db, lead);
    await this.notify.send([lead.holderUserId], {
      companyId: lead.companyId,
      type: 'CALLBACK_DUE',
      title: 'Callback due now',
      body: label,
      leadId,
      data: { ...info, callbackAt: lead.callbackAt?.toISOString() },
    });
    await logEvent(this.db, {
      companyId: lead.companyId,
      leadId,
      type: 'CALLBACK_DUE',
      actorUserId: null,
      data: { holderUserId: lead.holderUserId },
    });
    // The salesman has the usual clock to act on the callback; after that it counts as missed.
    const rules = await this.settings.rules(lead.companyId);
    await this.db
      .update(leads)
      .set({ callbackRemindAt: null, callbackMissAt: new Date(Date.now() + rules.clockMinutes * 60_000) })
      .where(eq(leads.id, leadId));
    await this.clock.scheduleCallbackMissed(leadId, actionId, rules.clockMinutes);
    return 'sent';
  }

  /** The callback time came and went with no new action within the clock: tell the salesman, TL, SM and GM. */
  async callbackMissed(leadId: string, actionId: string) {
    const [lead] = await this.db.select().from(leads).where(eq(leads.id, leadId));
    const [latest] = await this.db
      .select({ id: leadActions.id })
      .from(leadActions)
      .where(eq(leadActions.leadId, leadId))
      .orderBy(desc(leadActions.createdAt))
      .limit(1);
    if (!lead || !lead.holderUserId || latest?.id !== actionId) return 'stale';
    if (lead.status === 'MEETING' && lead.meetingAt) return this.meetingMissed(lead, actionId);
    if (lead.status !== 'CALL_BACK') return 'stale';
    if (await this.hasEventSince(leadId, 'CALLBACK_MISSED', await this.actionTime(actionId))) return 'stale';
    const rules = await this.settings.rules(lead.companyId);
    const to = new Set<string>([lead.holderUserId]);
    if (lead.teamLeaderId) to.add(lead.teamLeaderId);
    if (lead.salesManagerId) to.add(lead.salesManagerId);
    for (const id of await this.org.desk(lead.companyId, 'GM')) to.add(id);
    const info = await this.assignment.leadInfo(this.db, lead);
    const [holder] = await this.db.select({ name: users.name }).from(users).where(eq(users.id, lead.holderUserId));
    await this.notify.send([...to], {
      companyId: lead.companyId,
      type: 'CALLBACK_MISSED',
      title: `Callback missed: ${info.client}`,
      body: `${holder?.name ?? 'The salesman'} hasn't acted on the callback ${rules.clockMinutes} min after its time.`,
      leadId,
      data: { ...info, holder: holder?.name ?? null, callbackAt: lead.callbackAt?.toISOString(), minutes: rules.clockMinutes },
    });
    await logEvent(this.db, {
      companyId: lead.companyId,
      leadId,
      type: 'CALLBACK_MISSED',
      actorUserId: null,
      data: { holderUserId: lead.holderUserId, minutes: rules.clockMinutes },
    });
    await this.db.update(leads).set({ callbackMissAt: null }).where(eq(leads.id, leadId));
    return 'sent';
  }

  /** An hour before the meeting (or at its time, if it was booked for sooner): remind whoever holds the lead. */
  private async meetingDue(lead: LeadRow, actionId: string) {
    const at = lead.meetingAt!;
    if (await this.hasEventSince(lead.id, 'MEETING_DUE', await this.actionTime(actionId))) return 'stale';
    const label = await this.assignment.leadLabel(this.db, lead);
    const info = await this.assignment.leadInfo(this.db, lead);
    await this.notify.send([lead.holderUserId!], {
      companyId: lead.companyId,
      type: 'MEETING_DUE',
      title: `Meeting soon: ${info.client}`,
      body: label,
      leadId: lead.id,
      data: { ...info, meetingAt: at.toISOString(), meetingPlace: lead.meetingPlace },
    });
    await logEvent(this.db, {
      companyId: lead.companyId,
      leadId: lead.id,
      type: 'MEETING_DUE',
      actorUserId: null,
      data: { holderUserId: lead.holderUserId, meetingAt: at.toISOString() },
    });
    // A meeting takes a while, so its result has longer than a callback before it counts as missing.
    const missAt = new Date(at.getTime() + MEETING_MISS_MINUTES * 60_000);
    await this.db.update(leads).set({ callbackRemindAt: null, callbackMissAt: missAt }).where(eq(leads.id, lead.id));
    await this.clock.scheduleCallbackMissed(lead.id, actionId, Math.max(0, (missAt.getTime() - Date.now()) / 60_000));
    return 'sent' as const;
  }

  /** Two hours after the meeting's start with nothing recorded: tell the salesman, TL, SM and GM. */
  private async meetingMissed(lead: LeadRow, actionId: string) {
    if (await this.hasEventSince(lead.id, 'MEETING_MISSED', await this.actionTime(actionId))) return 'stale';
    const to = new Set([lead.holderUserId, lead.teamLeaderId, lead.salesManagerId].filter((x): x is string => !!x));
    for (const id of await this.org.desk(lead.companyId, 'GM')) to.add(id);
    const info = await this.assignment.leadInfo(this.db, lead);
    const [holder] = await this.db.select({ name: users.name }).from(users).where(eq(users.id, lead.holderUserId!));
    await this.notify.send([...to], {
      companyId: lead.companyId,
      type: 'MEETING_MISSED',
      title: `No result for the meeting: ${info.client}`,
      body: `${holder?.name ?? 'The salesman'} hasn't recorded what happened.`,
      leadId: lead.id,
      data: { ...info, holder: holder?.name ?? null, meetingAt: lead.meetingAt!.toISOString() },
    });
    await logEvent(this.db, {
      companyId: lead.companyId,
      leadId: lead.id,
      type: 'MEETING_MISSED',
      actorUserId: null,
      data: { holderUserId: lead.holderUserId, meetingAt: lead.meetingAt!.toISOString() },
    });
    await this.db.update(leads).set({ callbackMissAt: null }).where(eq(leads.id, lead.id));
    return 'sent' as const;
  }

  /** On worker start, make sure every running clock has its job (jobs are idempotent by id). */
  async recover() {
    const running = await this.db
      .select({ id: leads.id, seq: leads.clockSeq, deadline: leads.clockDeadline })
      .from(leads)
      .where(and(isNotNull(leads.clockDeadline), isNull(leads.clockExpiredAt)));
    for (const l of running) await this.clock.scheduleExpiry(l.id, l.seq, l.deadline!);
    if (running.length) this.log.log(`Re-armed ${running.length} running clocks`);
  }

  /**
   * The safety net for lost jobs (P0-4). Jobs go onto Redis after the database commits, so a Redis outage or a
   * crash in between loses them. Every minute the worker looks for work that is overdue and does it directly.
   * Each step re-checks under its own rules and is idempotent, so a job that also fires later does nothing.
   */
  async sweep(now = new Date()): Promise<{ expired: number; switched: number; callbacksDue: number; callbacksMissed: number }> {
    const out = { expired: 0, switched: 0, callbacksDue: 0, callbacksMissed: 0 };
    const cutoff = new Date(now.getTime() - SWEEP_GRACE_MS);

    // 1. Clocks that ran out but never expired. Expiring takes the lead out of this set.
    const overdue = await this.db
      .select({ id: leads.id, seq: leads.clockSeq })
      .from(leads)
      .where(and(isNull(leads.clockExpiredAt), isNotNull(leads.clockDeadline), lt(leads.clockDeadline, cutoff)))
      .orderBy(asc(leads.clockDeadline))
      .limit(SWEEP_BATCH);
    for (const l of overdue) if ((await this.expire(l.id, l.seq)) === 'expired') out.expired++;

    // 2. Auto-switches that are due. Each lead leaves the set whatever happens: moved, nobody left, or no longer due.
    const switches = await this.db
      .select({ id: leads.id, seq: leads.clockSeq, level: leads.autoSwitchLevel, due: leads.autoSwitchDueAt, companyId: leads.companyId })
      .from(leads)
      .where(lt(leads.autoSwitchDueAt, cutoff))
      .orderBy(asc(leads.autoSwitchDueAt))
      .limit(SWEEP_BATCH);
    for (const l of switches) {
      const [lead] = await this.db.select().from(leads).where(eq(leads.id, l.id));
      const rules = await this.settings.rules(l.companyId);
      const next = lead ? await this.db.transaction((tx) => this.nextStep(tx, lead, rules)) : null;
      if (next && (await this.autoSwitch(l.id, l.seq, next.level)) === 'switched') out.switched++;
      await this.clearIfUnchanged(l.id, 'autoSwitchDueAt', l.due!);
    }

    // 3. Callback and meeting reminders, then the alerts for missed ones, that are due. Sending moves the lead on; a stale one is cleared.
    const reminders = await this.db
      .select({ id: leads.id, due: leads.callbackRemindAt })
      .from(leads)
      .where(lt(leads.callbackRemindAt, cutoff))
      .orderBy(asc(leads.callbackRemindAt))
      .limit(SWEEP_BATCH);
    for (const l of reminders) {
      const action = await this.latestAction(l.id);
      if (action && (await this.callbackDue(l.id, action)) === 'sent') out.callbacksDue++;
      else await this.clearIfUnchanged(l.id, 'callbackRemindAt', l.due!);
    }
    const missed = await this.db
      .select({ id: leads.id, due: leads.callbackMissAt })
      .from(leads)
      .where(lt(leads.callbackMissAt, cutoff))
      .orderBy(asc(leads.callbackMissAt))
      .limit(SWEEP_BATCH);
    for (const l of missed) {
      const action = await this.latestAction(l.id);
      if (action && (await this.callbackMissed(l.id, action)) === 'sent') out.callbacksMissed++;
      else await this.clearIfUnchanged(l.id, 'callbackMissAt', l.due!);
    }
    if (out.expired || out.switched || out.callbacksDue || out.callbacksMissed) this.log.warn(`Sweeper caught lost jobs: ${JSON.stringify(out)}`);
    return out;
  }

  private async latestAction(leadId: string) {
    const [a] = await this.db
      .select({ id: leadActions.id })
      .from(leadActions)
      .where(eq(leadActions.leadId, leadId))
      .orderBy(desc(leadActions.createdAt))
      .limit(1);
    return a?.id ?? null;
  }

  /** Clears a due time the sweeper handled, unless something set a new one meanwhile. */
  private async clearIfUnchanged(leadId: string, field: 'autoSwitchDueAt' | 'callbackRemindAt' | 'callbackMissAt', was: Date) {
    await this.db
      .update(leads)
      .set({ [field]: null })
      .where(and(eq(leads.id, leadId), eq(leads[field], was)));
  }

  // ---------- helpers ----------

  /** The next auto-switch level, or the same level again while it still has tries left (e.g. the next teammate). */
  private async nextStep(tx: Tx, lead: LeadRow, rules: CompanyRules) {
    const used = await this.switchesThisRun(tx, lead.id);
    const open = STEPS.filter((s) => rules.autoSwitch[s.key].enabled && s.from.includes(lead.stage));
    const next = open.find((s) => {
      if (s.level > lead.autoSwitchLevel) return true;
      // Only the team step repeats: the next teammate, up to maxSalesmen (or the whole team if nothing comes after).
      if (s.level !== lead.autoSwitchLevel || s.key !== 'sameTeam') return false;
      const max = Math.max(1, rules.autoSwitch.sameTeam.maxSalesmen ?? 1);
      const nothingAfter = !open.some((o) => o.level > s.level);
      return nothingAfter || (used.get(s.level) ?? 0) < max;
    });
    return next ? { level: next.level, after: rules.autoSwitch[next.key].afterMinutes } : null;
  }

  private async actionTime(actionId: string) {
    const [a] = await this.db.select({ at: leadActions.createdAt }).from(leadActions).where(eq(leadActions.id, actionId));
    return a?.at ?? new Date(0);
  }

  /** Whether this lead already logged an event of this type at or after a moment. Makes reminders send once. */
  private async hasEventSince(leadId: string, type: (typeof leadEvents.$inferSelect)['type'], since: Date) {
    const [e] = await this.db
      .select({ id: leadEvents.id })
      .from(leadEvents)
      .where(and(eq(leadEvents.leadId, leadId), eq(leadEvents.type, type), gte(leadEvents.createdAt, since)))
      .limit(1);
    return !!e;
  }

  private async afterSwitch(r: AssignResult, chain: string[]) {
    await this.leadsService.afterAssign(r, null);
    const label = await this.assignment.leadLabel(this.db, r.lead);
    const info = await this.assignment.leadInfo(this.db, r.lead);
    const [to] = await this.db.select({ name: users.name }).from(users).where(eq(users.id, r.lead.holderUserId!));
    await this.notify.send(
      chain.filter((u) => u !== r.lead.holderUserId && u !== r.fromUserId),
      {
        companyId: r.lead.companyId,
        type: 'AUTO_SWITCHED',
        title: 'Lead moved automatically',
        body: `${label} had no action in time and went to ${to?.name ?? 'someone else'}.`,
        leadId: r.lead.id,
        data: { ...info, toUserId: r.lead.holderUserId, toName: to?.name ?? null, fromUserId: r.fromUserId },
      },
    );
  }

  /** The holder plus everyone above them that the rules name. */
  private async alertRecipients(tx: Tx, lead: LeadRow, rules: CompanyRules) {
    const out: Array<{ userId: string; role: Role | 'CEO' | 'HOLDER' }> = [];
    if (lead.holderUserId) out.push({ userId: lead.holderUserId, role: 'HOLDER' });
    const wants = new Set(rules.alertRoles);
    if (wants.has('TEAM_LEADER') && lead.teamLeaderId) out.push({ userId: lead.teamLeaderId, role: 'TEAM_LEADER' });
    if (wants.has('SALES_MANAGER') && lead.salesManagerId) out.push({ userId: lead.salesManagerId, role: 'SALES_MANAGER' });
    const roles = (['DIRECTOR', 'GM'] as Role[]).filter((r) => wants.has(r));
    // A lead left in Operations always reaches the GM.
    if (lead.stage === 'OPERATIONS' && !roles.includes('GM')) roles.push('GM');
    const above = await this.org.membersByRole(lead.companyId, roles, tx);
    for (const m of above) out.push({ userId: m.userId, role: m.role });
    // A lead back in the queue is with all of Operations, not with one of them.
    if (lead.stage === 'OPERATIONS' && !lead.holderUserId) for (const m of await this.org.membersByRole(lead.companyId, ['OPERATIONS'], tx)) out.push({ userId: m.userId, role: m.role });
    // With no GM, or with every seat above the holder empty, the CEO hears instead.
    const noGm = roles.includes('GM') && !above.some((m) => m.role === 'GM');
    const nobody = !out.some((o) => o.role !== 'HOLDER' && o.userId !== lead.holderUserId);
    if (wants.has('CEO') || noGm || nobody) for (const id of await this.org.ceoIds(tx)) out.push({ userId: id, role: 'CEO' });
    return out.filter((o, i) => out.findIndex((x) => x.userId === o.userId) === i);
  }

  private async context(tx: Tx, lead: LeadRow) {
    const label = await this.assignment.leadLabel(tx, lead);
    const name = async (id: string | null) =>
      id ? ((await tx.select({ n: users.name }).from(users).where(eq(users.id, id)))[0]?.n ?? null) : null;
    const team = lead.teamId ? (await tx.select({ n: orgUnits.name }).from(orgUnits).where(eq(orgUnits.id, lead.teamId)))[0]?.n : null;
    const [client, ...rest] = label.split(', ');
    return {
      client,
      request: rest.join(', ') || 'request',
      holder: (await name(lead.holderUserId)) ?? 'nobody',
      team: team ?? null,
      teamLeader: await name(lead.teamLeaderId),
      salesManager: await name(lead.salesManagerId),
    };
  }

  private async pickTarget(tx: Tx, lead: LeadRow, level: number, tried: Set<string>): Promise<string | null> {
    const c = lead.companyId;
    let candidates: string[] = [];
    if (level === 1 && lead.teamId) {
      candidates = (await this.org.membersOf(c, [lead.teamId], ['SALESMAN'], tx)).map((m) => m.userId);
    } else if (level === 2 && lead.salesUnitId) {
      const teams = (await this.org.childUnits(c, lead.salesUnitId, 'TEAM', tx)).filter((t) => t.id !== lead.teamId);
      candidates = (await this.org.membersOf(c, teams.map((t) => t.id), ['TEAM_LEADER'], tx)).map((m) => m.userId);
    } else if (level === 3) {
      const units = (await this.org.unitsOfKind(c, 'SALES_UNIT', tx)).filter((u) => u.id !== lead.salesUnitId);
      candidates = (await this.org.membersOf(c, units.map((u) => u.id), ['SALES_MANAGER'], tx)).map((m) => m.userId);
    }
    candidates = candidates.filter((u) => u !== lead.holderUserId && !tried.has(u));
    // Nobody gets a client while they are on leave.
    const away = await awayToday(tx, c, candidates);
    candidates = candidates.filter((u) => !away.has(u));
    if (!candidates.length) return null;
    // Random among those not tried yet, as Ahmed asked: nobody can predict or game who gets it next.
    return candidates[Math.floor(Math.random() * candidates.length)];
  }

  /** How many automatic moves happened at each level since a person last handed the lead on. */
  private async switchesThisRun(tx: Tx, leadId: string) {
    const rows = await tx
      .select({ mode: leadAssignments.mode, stage: leadAssignments.stage })
      .from(leadAssignments)
      .where(eq(leadAssignments.leadId, leadId))
      .orderBy(desc(leadAssignments.createdAt));
    const out = new Map<number, number>();
    for (const r of rows) {
      if (r.mode !== 'AUTO_SWITCH') break;
      const level = r.stage === 'SALESMAN' ? 1 : r.stage === 'TEAM_LEADER' ? 2 : 3;
      out.set(level, (out.get(level) ?? 0) + 1);
    }
    return out;
  }
}

/** How late something must be before the sweeper steps in, so it doesn't race a job that is about to run. */
const SWEEP_GRACE_MS = 60_000;
const SWEEP_BATCH = 200;

/** The role each step looks for, so a team leader who also sells gets the lead as team leader. */
const LANDS_ON: Record<number, Role> = { 1: 'SALESMAN', 2: 'TEAM_LEADER', 3: 'SALES_MANAGER' };

const REASONS: Record<number, string> = {
  1: 'No action in time. Moved to another salesman in the same team.',
  2: 'No action in time. Moved to another team under the same sales manager.',
  3: 'No action in time. Moved to another sales manager.',
};

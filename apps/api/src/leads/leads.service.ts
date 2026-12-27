import { BadRequestException, ConflictException, ForbiddenException, HttpException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, desc, eq, inArray, ne } from 'drizzle-orm';
import { RECYCLABLE_STATUSES, normalizePhone, type ReferrerInput, type AssignableTarget, type CreateLeadInput, type DuplicateCheck, type LeadStage, type Role } from '@nova/shared';
import { DB } from '../common/tokens';
import type { Db, Tx } from '../database/db';
import { clients, leads, orgUnits, users } from '../database/schema';
import { hasRole, unitsWithRole } from '../auth/actor';
import type { CompanyActor } from '../auth/decorators';
import { awayToday } from '../org/away';
import { OrgService } from '../org/org.service';
import { SettingsService } from '../settings/settings.service';
import { NotificationsService } from '../notifications/notifications.service';
import { ClockService } from '../clock/clock.service';
import { minutesFromNow } from '../common/time';
import { CampaignsService } from '../campaigns/campaigns.service';
import { AccessService } from './access.service';
import { ReferralsService } from './referrals.service';
import { AssignmentService, type AssignResult } from './assignment.service';
import { STRUCTURE_MAX, warnIfCapped } from '../common/page';
import { selectLeadSummaries } from './lead-query';
import { logEvent } from './events';
import { LeadQueriesService, type LeadRow } from './lead-queries.service';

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

/** Adding leads, their referrer and campaign, and handing them on. */
@Injectable()
export class LeadsService {
  constructor(
    private readonly queries: LeadQueriesService,
    @Inject(DB) private readonly db: Db,
    private readonly access: AccessService,
    private readonly assignment: AssignmentService,
    private readonly org: OrgService,
    private readonly settings: SettingsService,
    private readonly notify: NotificationsService,
    private readonly clock: ClockService,
    private readonly campaigns: CampaignsService,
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

  // ---------- hand-offs ----------

  /** Who this person may hand the lead to, least loaded first. */
  async targets(a: CompanyActor, leadId: string): Promise<AssignableTarget[]> {
    const lead = await this.queries.getRow(a, leadId);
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
}

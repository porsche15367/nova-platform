import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, eq, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import { CONTRACT_PAGES_REQUIRED, DEAL_ACTIONS, meetingRemindAt, meetingResultNeeded, NOT_REACHABLE_LIMIT, valueGap, VALUE_FAR, type RecordActionInput } from '@nova/shared';
import { DB } from '../common/tokens';
import type { Db, Tx } from '../database/db';
import { attachments, deals, developers, leadActions, leads, projects, properties } from '../database/schema';
import type { CompanyActor } from '../auth/decorators';
import { OrgService } from '../org/org.service';
import { SettingsService } from '../settings/settings.service';
import { NotificationsService } from '../notifications/notifications.service';
import { ClockService } from '../clock/clock.service';
import { PerformanceService } from '../performance/performance.service';
import { addDays, businessDay } from '../common/time';
import { PlansService } from '../deals/plans.service';
import { AssignmentService } from './assignment.service';
import { logEvent } from './events';
import { type LeadRow } from './lead-queries.service';



/** What a salesman records on a lead: calls, meetings, reservations and deals. */
@Injectable()
export class LeadActionsService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly assignment: AssignmentService,
    private readonly org: OrgService,
    private readonly settings: SettingsService,
    private readonly notify: NotificationsService,
    private readonly clock: ClockService,
    private readonly perf: PerformanceService,
    private readonly plans: PlansService,
  ) {}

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
}

import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, eq, gte, inArray, isNotNull, lt, lte, sql } from 'drizzle-orm';
import { REMIND_HOUR, RESERVATION_MAX_DAYS, RESERVATION_WARN_DAYS, type LeadReservation } from '@nova/shared';
import { addDays, businessDay } from '../common/time';
import { DB } from '../common/tokens';
import { env } from '../config/env';
import type { Db } from '../database/db';
import { clients, deals, leads } from '../database/schema';
import type { CompanyActor } from '../auth/decorators';
import { AccessService } from '../leads/access.service';
import { logEvent } from '../leads/events';
import { NotificationsService } from '../notifications/notifications.service';
import { OrgService } from '../org/org.service';
import { notReplaced } from './replaced';

/** Still waiting for the client: Finance hasn't cancelled it, nor collected on it. */
const WAITING = ['SENT_TO_FINANCE', 'IN_REVIEW'] as const;
const waiting = () => and(eq(deals.kind, 'RESERVATION'), inArray(deals.financeStatus, [...WAITING]), isNotNull(deals.expiresOn), notReplaced());

/**
 * A reservation holds its unit until a last day. Nothing is cancelled by itself when that day passes: the client may have
 * paid a deposit. The people who can act on it are told instead, two days before and once it is over.
 */
@Injectable()
export class ReservationsService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly access: AccessService,
    private readonly org: OrgService,
    private readonly notify: NotificationsService,
  ) {}

  /** The reservations in force on a lead, the first to end on top. The caller has checked that the reader may see the lead. */
  async onLead(a: CompanyActor, leadId: string): Promise<LeadReservation[]> {
    const rows = await this.db
      .select()
      .from(deals)
      .where(and(eq(deals.companyId, a.companyId), eq(deals.leadId, leadId), waiting()))
      .orderBy(asc(deals.expiresOn), asc(deals.id))
      .limit(20);
    return rows.map((d) => ({ dealId: d.id, unit: d.unit, project: d.project, expiresOn: d.expiresOn!, canExtend: this.access.canExtendReservation(a, d) }));
  }

  /** Gives the client until another day. The reason goes into the lead's history. */
  async extend(a: CompanyActor, id: string, until: string, reason: string) {
    const today = businessDay();
    if (until <= today) throw new BadRequestException({ code: 'EXTEND_PAST', message: 'Pick a day after today' });
    if (until > addDays(today, RESERVATION_MAX_DAYS)) {
      throw new BadRequestException({ code: 'EXTEND_FAR', message: `Pick a day within ${RESERVATION_MAX_DAYS} days` });
    }
    return this.db.transaction(async (tx) => {
      const [d] = await tx
        .select()
        .from(deals)
        .where(and(eq(deals.id, id), eq(deals.companyId, a.companyId)))
        .for('update');
      if (!d || !this.access.canSeeDeal(a, d)) throw new NotFoundException('Deal not found');
      if (!this.access.canExtendReservation(a, d)) throw new ForbiddenException('Your role cannot extend this reservation');
      const [live] = await tx.select({ id: deals.id }).from(deals).where(and(eq(deals.id, id), waiting()));
      if (!live) throw new ConflictException({ code: 'NOT_WAITING', message: 'This reservation is no longer waiting: it was sold, collected or cancelled' });
      if (d.expiresOn === until) return { ok: true, expiresOn: until };
      await tx.update(deals).set({ expiresOn: until }).where(eq(deals.id, id));
      await logEvent(tx, {
        companyId: a.companyId,
        leadId: d.leadId,
        type: 'RESERVATION_EXTENDED',
        actorUserId: a.userId,
        data: { dealId: id, unit: d.unit, from: d.expiresOn, to: until, reason },
      });
      return { ok: true, expiresOn: until };
    });
  }

  /** Runs in the worker's minute sweep, from the morning on. Each alert is claimed on the row, so replicas don't repeat it. */
  async sweep(now = new Date()) {
    const today = businessDay(now);
    const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: env().BUSINESS_TZ, hour: '2-digit', hourCycle: 'h23' }).format(now));
    if (hour < REMIND_HOUR) return;
    const pick = { deal: deals, client: clients.name, holderId: leads.holderUserId, stage: leads.stage, teamLeaderId: leads.teamLeaderId, salesManagerId: leads.salesManagerId };
    const due = (ended: boolean) =>
      this.db
        .select(pick)
        .from(deals)
        .innerJoin(leads, eq(leads.id, deals.leadId))
        .innerJoin(clients, eq(clients.id, deals.clientId))
        .where(
          and(
            waiting(),
            ended
              ? and(lt(deals.expiresOn, today), sql`${deals.expiryToldOn} is distinct from ${deals.expiresOn}`)
              : and(
                  gte(deals.expiresOn, today),
                  lte(deals.expiresOn, addDays(today, RESERVATION_WARN_DAYS)),
                  sql`${deals.expiryWarnedOn} is distinct from ${deals.expiresOn}`,
                  // A one-day reservation made this morning is no news to the person who made it.
                  sql`(${deals.createdAt} at time zone ${env().BUSINESS_TZ})::date < ${today}::date`,
                ),
          ),
        )
        .orderBy(asc(deals.expiresOn), asc(deals.id))
        .limit(200);
    for (const ended of [false, true]) {
      for (const r of await due(ended)) {
        const day = r.deal.expiresOn!;
        const mark = ended ? { expiryToldOn: day } : { expiryWarnedOn: day };
        const col = ended ? deals.expiryToldOn : deals.expiryWarnedOn;
        const mine = await this.db.transaction(async (tx) => {
          const [row] = await tx
            .update(deals)
            .set(mark)
            .where(and(eq(deals.id, r.deal.id), eq(deals.expiresOn, day), inArray(deals.financeStatus, [...WAITING]), sql`${col} is distinct from ${day}::date`))
            .returning({ id: deals.id });
          if (row && ended) {
            await logEvent(tx, { companyId: r.deal.companyId, leadId: r.deal.leadId, type: 'RESERVATION_ENDED', actorUserId: null, data: { dealId: r.deal.id, unit: r.deal.unit, day } });
          }
          return !!row;
        });
        if (!mine) continue;
        const finance = (await this.org.membersByRole(r.deal.companyId, ['FINANCE'])).map((m) => m.userId);
        // The lead may have moved since: whoever has the client now is the one to call them.
        const salesman = r.stage === 'SALESMAN' && r.holderId ? r.holderId : r.deal.salesmanId;
        const to = [salesman, r.teamLeaderId, ended ? r.salesManagerId : null, ...finance].filter((x): x is string => !!x);
        await this.notify.send(to, {
          companyId: r.deal.companyId,
          type: ended ? 'RESERVATION_ENDED' : 'RESERVATION_ENDING',
          title: ended ? `The reservation of unit ${r.deal.unit} has ended` : `The reservation of unit ${r.deal.unit} ends on ${day}`,
          body: ended
            ? `${r.client}'s last day was ${day}. Extend it, or ask Finance to cancel it so the unit goes back on sale.`
            : `Ask ${r.client} to sign, or extend the reservation.`,
          leadId: r.deal.leadId,
          data: { client: r.client, code: r.deal.unit, day, dealId: r.deal.id },
        });
      }
    }
  }
}

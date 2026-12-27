import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, desc, eq, gt, inArray, lte, ne, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { DealItem, DealPage, FinanceStatus } from '@nova/shared';
import { PAGE_DEFAULT, PAGE_MAX } from '../common/page';
import { DB } from '../common/tokens';
import type { Db, Tx } from '../database/db';
import { attachments, clients, deals, leadEvents, leads, orgUnits, properties, users } from '../database/schema';
import { hasRole } from '../auth/actor';
import type { CompanyActor } from '../auth/decorators';
import { SettingsService } from '../settings/settings.service';
import { addDays, businessDay } from '../common/time';
import { AccessService } from '../leads/access.service';
import { logEvent } from '../leads/events';
import { HandoverService } from '../leads/handover.service';
import { NotificationsService } from '../notifications/notifications.service';
import { OrgService } from '../org/org.service';
import { nothingAfter } from '../org/leaving';
import { laterDeal, notReplaced, reservationsBehind, sameUnit } from './replaced';

const team = alias(orgUnits, 'team');
/** Offset paging gets slower the further it goes: beyond this, ask for a filter. */
/** "N new deals" counts up to this many; the app shows 99+ at the cap. */
const NEWER_CAP = 100;
const DEAL_OFFSET_MAX = 10_000;

@Injectable()
export class DealsService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly access: AccessService,
    private readonly settings: SettingsService,
    private readonly handover: HandoverService,
    private readonly org: OrgService,
    private readonly notify: NotificationsService,
  ) {}

  /**
   * Newest first, in numbered pages: the one list paged by offset (Finance works in batches and comes back to
   * "page 3"). The order (created_at, id) never changes for a row, and asOf freezes the set, so page 3 is the same
   * rows after a reload. A reservation the client went on to buy is shown on its done deal, not as a line of its own. total is counted only when asked (once per filter change), and newer counts deals after asOf.
   */
  async list(
    a: CompanyActor,
    f: { mine?: boolean; status?: FinanceStatus; page?: number; limit?: number; asOf?: string; withTotal?: boolean },
  ): Promise<DealPage> {
    const limit = Math.min(f.limit ?? PAGE_DEFAULT, PAGE_MAX);
    const page = f.page ?? 1;
    if (page * limit > DEAL_OFFSET_MAX) throw new BadRequestException({ code: 'PAGE_TOO_FAR', message: 'Narrow the list with a filter to go further.' });
    const asOf = f.asOf ? new Date(f.asOf) : new Date();
    const scope: SQL[] = [this.access.dealScope(a)];
    if (f.mine) scope.push(eq(deals.salesmanId, a.userId));
    if (f.status) scope.push(eq(deals.financeStatus, f.status));
    // A reservation gives way only to a done deal this same list shows.
    const seen = and(this.access.dealScope(a, laterDeal), f.mine ? eq(laterDeal.salesmanId, a.userId) : undefined);
    const conds = [...scope, lte(deals.createdAt, asOf), notReplaced({ asOf, seen })];
    const rows = await this.db
      .select({
        d: deals,
        client: { id: clients.id, name: clients.name, phone: clients.phoneDisplay },
        salesmanName: users.name,
        teamName: team.name,
      })
      .from(deals)
      .innerJoin(clients, eq(clients.id, deals.clientId))
      .innerJoin(users, eq(users.id, deals.salesmanId))
      .leftJoin(team, eq(team.id, deals.teamId))
      .where(and(...conds))
      .orderBy(sql`${deals.createdAt} desc nulls last`, sql`${deals.id} desc nulls last`)
      .limit(limit)
      .offset((page - 1) * limit);
    const ids = rows.map((r) => r.d.id);
    const behind = (await reservationsBehind(this.db, a.companyId, rows.map((r) => r.d))).filter((r) => this.access.canSeeDeal(a, r) && (!f.mine || r.salesmanId === a.userId));
    const pages = ids.length
      ? await this.db
          .select({ id: attachments.id, ownerId: attachments.ownerId, pageNo: attachments.pageNo, fileName: attachments.fileName })
          .from(attachments)
          .where(and(eq(attachments.ownerType, 'deal'), inArray(attachments.ownerId, [...ids, ...behind.map((r) => r.id)])))
      : [];
    // Units Inventory put back by hand while the deal was live, newest release per deal.
    const releases = ids.length
      ? await this.db
          .select({ dealId: sql<string>`${leadEvents.data}->>'dealId'`, by: users.name, at: leadEvents.createdAt, reason: sql<string>`${leadEvents.data}->>'reason'` })
          .from(leadEvents)
          .leftJoin(users, eq(users.id, leadEvents.actorUserId))
          .where(
            and(
              eq(leadEvents.companyId, a.companyId),
              eq(leadEvents.type, 'UNIT_RELEASED'),
              inArray(leadEvents.leadId, [...new Set(rows.map((r) => r.d.leadId))]),
            ),
          )
          .orderBy(leadEvents.id)
      : [];
    const released = new Map(releases.map((x) => [x.dealId, { by: x.by ?? '', at: x.at.toISOString(), reason: x.reason ?? '' }]));
    // "N new" only needs to know up to 100 (shown as 99+), so it reads at most 100 index entries after asOf.
    const newerRows = this.db
      .select({ one: sql`1` })
      .from(deals)
      .where(and(...scope, gt(deals.createdAt, asOf), notReplaced({ seen })))
      .limit(NEWER_CAP)
      .as('newer');
    const [nw] = await this.db.select({ n: sql<number>`count(*)::int` }).from(newerRows);
    // The total is a full count of the frozen set, so it runs only when asked (once per filter change).
    const [tot] = f.withTotal
      ? await this.db.select({ n: sql<number>`count(*)::int` }).from(deals).where(and(...conds))
      : [null];
    const counts = { total: tot?.n ?? 0, newer: nw?.n ?? 0 };
    const pagesOf = (dealId: string) =>
      pages
        .filter((p) => p.ownerId === dealId)
        .sort((x, y) => (x.pageNo ?? 0) - (y.pageNo ?? 0))
        .map((p) => ({ id: p.id, pageNo: p.pageNo ?? 0, fileName: p.fileName }));
    const items = rows.map((r) => ({
      id: r.d.id,
      kind: r.d.kind,
      leadId: r.d.leadId,
      client: r.client,
      salesman: { id: r.d.salesmanId, name: r.salesmanName },
      team: r.d.teamId && r.teamName ? { id: r.d.teamId, name: r.teamName } : null,
      unit: r.d.unit,
      project: r.d.project,
      developer: r.d.developer,
      value: r.d.value,
      listPrice: r.d.listPrice,
      expiresOn: r.d.expiresOn,
      canExtend: this.access.canExtendReservation(a, r.d),
      financeStatus: r.d.financeStatus,
      planStatus: r.d.planStatus,
      contractPages: pagesOf(r.d.id),
      reservations:
        r.d.kind === 'DONE_DEAL' && r.d.financeStatus !== 'CANCELLED'
          ? behind.filter((x) => sameUnit(x, r.d)).map((x) => ({ id: x.id, value: x.value, createdAt: x.createdAt.toISOString(), contractPages: pagesOf(x.id) }))
          : [],
      createdAt: r.d.createdAt.toISOString(),
      unitReleased: released.get(r.d.id) ?? null,
    }));
    return { items, page, limit, asOf: asOf.toISOString(), total: f.withTotal ? (counts?.total ?? 0) : null, newer: counts?.newer ?? 0 };
  }

  /**
   * Finance moves a deal through its own steps. Cancelling one frees its unit, opens the client's lead again, holds the
   * team's commission (team_share_released) and tells the people it touches; bringing it back undoes all of that.
   */
  async setStatus(a: CompanyActor, id: string, status: FinanceStatus, reason: string | null = null) {
    if (!hasRole(a, 'CEO', 'FINANCE', 'GM')) throw new ForbiddenException();
    const done = await this.db.transaction(async (tx) => {
      // The lead first, then the deal: the same order as a salesman recording a deal.
      const [of] = await tx.select({ leadId: deals.leadId }).from(deals).where(and(eq(deals.id, id), eq(deals.companyId, a.companyId)));
      if (!of) throw new NotFoundException();
      const [lead] = await tx.select().from(leads).where(eq(leads.id, of.leadId)).for('update');
      const [d] = await tx
        .select()
        .from(deals)
        .where(and(eq(deals.id, id), eq(deals.companyId, a.companyId)))
        .for('update');
      if (!d) throw new NotFoundException();
      const was = d.financeStatus === 'CANCELLED';
      const now = status === 'CANCELLED';
      if (now && !was && (reason?.length ?? 0) < 3) throw new BadRequestException({ code: 'CANCEL_REASON', message: 'Say why the deal is cancelled' });
      if (d.propertyId && was !== now) {
        const mine = d.kind === 'DONE_DEAL' ? 'SOLD' : 'RESERVED';
        const [held] = await tx
          .select({ id: deals.id })
          .from(deals)
          .where(and(eq(deals.propertyId, d.propertyId), eq(deals.leadId, d.leadId), eq(deals.kind, 'RESERVATION'), ne(deals.financeStatus, 'CANCELLED'), ne(deals.id, d.id)));
        if (now) {
          // Free the unit. It falls back to another reservation by the same client, if one still stands.
          await tx
            .update(properties)
            .set({ status: held ? 'RESERVED' : 'AVAILABLE', updatedAt: new Date() })
            .where(and(eq(properties.id, d.propertyId), eq(properties.status, mine)));
        } else {
          // Bringing a cancelled deal back needs its unit to be free again, or reserved by the same client.
          const [back] = await tx
            .update(properties)
            .set({ status: mine, updatedAt: new Date() })
            .where(and(eq(properties.id, d.propertyId), inArray(properties.status, held ? ['AVAILABLE', 'RESERVED'] : ['AVAILABLE'])))
            .returning({ id: properties.id });
          if (!back) throw new ConflictException(`Unit ${d.unit} has been taken since this deal was cancelled`);
        }
      }
      // A cancelled reservation that comes back after its last day gets a full new period, not an instant "ended".
      const today = businessDay();
      const renew = was && !now && d.kind === 'RESERVATION' && (!d.expiresOn || d.expiresOn < today);
      const expiresOn = renew ? addDays(today, (await this.settings.rules(a.companyId, tx)).reservationDays) : d.expiresOn;
      await tx.update(deals).set({ financeStatus: status, expiresOn }).where(eq(deals.id, d.id));
      if (was === now) return null;
      await logEvent(tx, {
        companyId: a.companyId,
        leadId: d.leadId,
        type: now ? 'DEAL_CANCELLED' : 'DEAL_RESTORED',
        actorUserId: a.userId,
        data: { dealId: d.id, unit: d.unit, kind: d.kind, ...(now ? { reason } : {}) },
      });
      const open = await this.followDeals(tx, lead);
      const after = open ? await this.handover.rescue(tx, open, a.userId) : nothingAfter;
      return { deal: d, cancelled: now, after };
    });
    if (done) {
      await done.after();
      await this.tellTeam(a, done.deal, done.cancelled, reason);
    }
    return { ok: true };
  }

  /**
   * A lead says Done deal or Reservation only while it has one that stands. Cancel the last one and the client is
   * Interested again, for the salesman to pick up. Returns the lead when it is open again.
   */
  private async followDeals(tx: Tx, lead: typeof leads.$inferSelect) {
    const standing = await tx.select({ kind: deals.kind }).from(deals).where(and(eq(deals.leadId, lead.id), ne(deals.financeStatus, 'CANCELLED')));
    const sold = standing.some((d) => d.kind === 'DONE_DEAL');
    const byDeal = lead.status === 'DONE_DEAL' || lead.status === 'RESERVATION';
    // What the salesman recorded since then stands, unless there is a sale.
    const status = sold ? 'DONE_DEAL' : byDeal || (standing.length && lead.status === 'INTERESTED') ? (standing.length ? 'RESERVATION' : 'INTERESTED') : lead.status;
    if (status === lead.status) return null;
    const [now] = await tx
      .update(leads)
      .set({ status, updatedAt: new Date(), ...(sold ? { callbackAt: null, meetingAt: null, meetingPlace: null, lostReason: null, callbackRemindAt: null, callbackMissAt: null, clockDeadline: null } : {}) })
      .where(eq(leads.id, lead.id))
      .returning();
    return sold ? null : now;
  }

  /** The salesman, whoever has the client now, everyone above them, and Finance. The CEO too, if the team was already paid for the sale. */
  private async tellTeam(a: CompanyActor, d: typeof deals.$inferSelect, cancelled: boolean, reason: string | null) {
    const [l] = await this.db
      .select({ client: clients.name, holder: leads.holderUserId, teamLeader: leads.teamLeaderId, manager: leads.salesManagerId })
      .from(leads)
      .innerJoin(clients, eq(clients.id, leads.clientId))
      .where(eq(leads.id, d.leadId));
    const { rows } = await this.db.execute(sql`
      select 1 from commission_shares s join commission_parts c on c.id = s.part_id where c.deal_id = ${d.id} and team_share_used(s.entry_id, s.user_id) > 0 limit 1`);
    const to = [d.salesmanId, l.holder, l.teamLeader, l.manager, ...(await this.org.desk(a.companyId, 'GM')), ...(await this.org.desk(a.companyId, 'FINANCE')), ...(rows.length ? await this.org.ceoIds() : [])];
    await this.notify.send(
      to.filter((id): id is string => !!id && id !== a.userId),
      {
        companyId: a.companyId,
        type: cancelled ? 'DEAL_CANCELLED' : 'DEAL_RESTORED',
        title: `Deal ${cancelled ? 'cancelled' : 'brought back'}: ${l.client}`,
        body: `Unit ${d.unit}, by ${a.name}${cancelled ? `: ${reason}` : ''}.`,
        leadId: d.leadId,
        data: { client: l.client, code: d.unit, by: a.name, reason, dealId: d.id, kind: d.kind },
      },
    );
  }
}

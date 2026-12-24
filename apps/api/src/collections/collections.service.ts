import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, desc, eq, inArray, isNull, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { spreadPaid, type CollectionDetail, type CollectionEvent, type CollectionEventType, type CollectionItem, type CollectionSummary, type CollectView, type Page } from '@nova/shared';
import type { CompanyActor } from '../auth/decorators';
import { PAGE_DEFAULT } from '../common/page';
import { businessDay } from '../common/time';
import { DB } from '../common/tokens';
import type { Db, Tx } from '../database/db';
import { attachments, clientPayments, collectionEvents, dealCollections, dealInstallments, deals, users } from '../database/schema';
import { openDeals } from './open-deals';

const remover = alias(users, 'remover');
const DAY = 86_400_000;
/** Reminders can be put off by up to a year at a time. */
const REMIND_MAX_DAYS = 366;

const VIEWS: Record<CollectView, SQL> = {
  now: sql`d.open and d.due_date is not null and d.ring_at <= now()`,
  later: sql`d.open and d.due_date is not null and d.ring_at > now()`,
  plan: sql`d.open and d.plan_status <> 'CHECKED'`,
};

/** The accountant follows each done deal: did the client pay the developer, how much, and when to ask again. */
@Injectable()
export class CollectionsService {
  constructor(@Inject(DB) private readonly db: Db) {}

  private item(r: Record<string, unknown>): CollectionItem {
    const due = r['due_date'] as string | null;
    return {
      dealId: r['deal_id'] as string,
      clientName: r['client_name'] as string,
      salesmanName: r['salesman_name'] as string,
      unit: r['unit'] as string,
      project: r['project'] as string | null,
      developer: r['developer'] as string | null,
      planStatus: r['plan_status'] as CollectionItem['planStatus'],
      price: Number(r['price']),
      paid: Number(r['paid']),
      next: due ? { amount: Number(r['due_amount']), dueDate: due, daysLate: Math.max(0, Math.round((Date.parse(businessDay()) - Date.parse(due)) / DAY)) } : null,
      remind: r['remind_at'] ? { at: new Date(r['remind_at'] as string).toISOString(), reason: (r['remind_reason'] as string) ?? '' } : null,
    };
  }

  private rows(where: SQL, tail: SQL = sql``) {
    return this.db.execute(sql`with d as (${openDeals()}) select d.*, cl.name as client_name, u.name as salesman_name
      from d join clients cl on cl.id = d.client_id join users u on u.id = d.salesman_id where ${where} ${tail}`);
  }

  async summary(a: CompanyActor): Promise<CollectionSummary> {
    const r = await this.db.execute(sql`with d as (${openDeals()} and d.company_id = ${a.companyId})
      select count(*) filter (where ${VIEWS.now})::int as now, count(*) filter (where ${VIEWS.later})::int as later, count(*) filter (where ${VIEWS.plan})::int as plan from d`);
    return r.rows[0] as unknown as CollectionSummary;
  }

  /** Soonest first. The order moves as deals are handled, so pages go by position rather than by a frozen key. */
  async list(a: CompanyActor, f: { view: CollectView; q?: string; limit?: number; cursor?: string }): Promise<Page<CollectionItem>> {
    const limit = f.limit ?? PAGE_DEFAULT;
    const from = Math.min(10_000, Math.max(0, Number(f.cursor) || 0));
    const like = f.q?.trim() ? `%${f.q.trim().replace(/[%_]/g, '')}%` : null;
    const search = like ? sql`and (cl.name ilike ${like} or d.unit ilike ${like} or d.project ilike ${like} or d.developer ilike ${like})` : sql``;
    const { rows } = await this.rows(sql`d.company_id = ${a.companyId} and ${VIEWS[f.view]} ${search}`, sql`order by d.due_date nulls first, d.created_at, d.deal_id limit ${limit + 1} offset ${from}`);
    return { items: rows.slice(0, limit).map((r) => this.item(r)), nextCursor: rows.length > limit ? String(from + limit) : null };
  }

  async get(a: CompanyActor, dealId: string): Promise<CollectionDetail> {
    const { rows } = await this.rows(sql`d.company_id = ${a.companyId} and d.deal_id = ${dealId}`);
    const r = rows[0];
    if (!r) throw new NotFoundException('Deal not found');
    const item = this.item(r);
    const [installments, payments, history] = await Promise.all([
      r['plan_id'] ? this.db.select().from(dealInstallments).where(eq(dealInstallments.planId, r['plan_id'] as string)).orderBy(dealInstallments.position) : [],
      this.db
        .select({ p: clientPayments, byName: users.name, removedByName: remover.name })
        .from(clientPayments)
        .innerJoin(users, eq(users.id, clientPayments.recordedBy))
        .leftJoin(remover, eq(remover.id, clientPayments.removedBy))
        .where(eq(clientPayments.dealId, dealId))
        .orderBy(desc(clientPayments.paidOn), desc(clientPayments.createdAt)),
      this.db
        .select({ e: collectionEvents, byName: users.name })
        .from(collectionEvents)
        .innerJoin(users, eq(users.id, collectionEvents.actorId))
        .where(eq(collectionEvents.dealId, dealId))
        .orderBy(desc(collectionEvents.id))
        .limit(200),
    ]);
    return {
      ...item,
      followPercent: Number(r['follow_percent']),
      open: !!r['open'],
      installments: spreadPaid(installments.map((x) => ({ position: x.position, percent: x.percent, amount: x.amount, dueDate: x.dueDate })), item.paid),
      payments: payments.map(({ p, byName, removedByName }) => ({
        id: p.id,
        paidOn: p.paidOn,
        amount: p.amount,
        note: p.note,
        proofId: p.proofId,
        byName,
        createdAt: p.createdAt.toISOString(),
        removed: p.removedAt ? { byName: removedByName ?? '', reason: p.removedReason ?? '', at: p.removedAt.toISOString() } : null,
      })),
      history: history.map(({ e, byName }) => ({ id: e.id, type: e.type, byName, at: e.createdAt.toISOString(), data: e.data })),
    };
  }

  // ---------- what the accountant records ----------

  /** Runs work with the deal locked, so two payments recorded at once can't pass the price together. */
  private async change(a: CompanyActor, dealId: string, work: (tx: Tx, d: typeof deals.$inferSelect) => Promise<void>): Promise<CollectionDetail> {
    await this.db.transaction(async (tx) => {
      const [d] = await tx.select().from(deals).where(and(eq(deals.id, dealId), eq(deals.companyId, a.companyId), eq(deals.kind, 'DONE_DEAL'))).for('update');
      if (!d) throw new NotFoundException('Deal not found');
      if (d.financeStatus === 'CANCELLED') throw new ConflictException({ code: 'DEAL_CANCELLED', message: 'This deal was cancelled' });
      await work(tx, d);
    });
    return this.get(a, dealId);
  }

  private log(tx: Tx, a: CompanyActor, dealId: string, type: CollectionEventType, data: CollectionEvent['data']) {
    return tx.insert(collectionEvents).values({ companyId: a.companyId, dealId, type, actorId: a.userId, data });
  }

  addPayment(a: CompanyActor, dealId: string, b: { paidOn: string; amount: number; proofId: string; note?: string | null }) {
    if (b.paidOn > businessDay()) throw new BadRequestException({ code: 'PAID_FUTURE', message: 'The date can’t be after today' });
    return this.change(a, dealId, async (tx, d) => {
      const [{ paid }] = await tx
        .select({ paid: sql<string>`coalesce(sum(${clientPayments.amount}), 0)` })
        .from(clientPayments)
        .where(and(eq(clientPayments.dealId, dealId), isNull(clientPayments.removedAt)));
      if (Number(paid) + b.amount > d.value * 100) throw new ConflictException({ code: 'OVER_PRICE', message: 'This is more than what is left of the price' });
      const [p] = await tx
        .insert(clientPayments)
        .values({ companyId: a.companyId, dealId, paidOn: b.paidOn, amount: b.amount, note: b.note?.trim() || null, proofId: b.proofId, recordedBy: a.userId })
        .returning();
      const [file] = await tx
        .update(attachments)
        .set({ ownerType: 'client_payment', ownerId: p.id })
        .where(and(eq(attachments.id, b.proofId), eq(attachments.companyId, a.companyId), eq(attachments.uploadedBy, a.userId), isNull(attachments.ownerId)))
        .returning({ id: attachments.id });
      if (!file) throw new BadRequestException({ code: 'PROOF', message: 'Upload the receipt or statement again' });
      await this.log(tx, a, dealId, 'PAYMENT_ADDED', { amount: b.amount, date: b.paidOn });
    });
  }

  async removePayment(a: CompanyActor, id: string, reason: string) {
    const [p] = await this.db.select({ dealId: clientPayments.dealId }).from(clientPayments).where(and(eq(clientPayments.id, id), eq(clientPayments.companyId, a.companyId)));
    if (!p) throw new NotFoundException('Payment not found');
    return this.change(a, p.dealId, async (tx) => {
      const [gone] = await tx
        .update(clientPayments)
        .set({ removedBy: a.userId, removedAt: new Date(), removedReason: reason })
        .where(and(eq(clientPayments.id, id), isNull(clientPayments.removedAt)))
        .returning();
      if (!gone) throw new ConflictException({ code: 'GONE', message: 'This payment was already removed' });
      // Commission already in the books was earned by what the client paid.
      const { rows } = await tx.execute(sql`
        select 1 from commission_parts c join deals d on d.id = c.deal_id
         where c.deal_id = ${p.dealId} and c.earned_on is not null and not c.opening
           and (select coalesce(sum(amount), 0) from client_payments where deal_id = d.id and removed_at is null) * 10000 < d.value * 100 * c.client_percent limit 1`);
      if (rows.length) throw new ConflictException({ code: 'COMMISSION_EARNED', message: 'Nova’s commission for this payment is already in the books. Reverse that entry first' });
      await this.log(tx, a, p.dealId, 'PAYMENT_REMOVED', { amount: gone.amount, date: gone.paidOn, reason });
    });
  }

  /** "Not yet": ask again at this time. The due date stays, so the deal still shows how late it is. */
  remind(a: CompanyActor, dealId: string, b: { at: string; reason: string }) {
    const at = new Date(b.at);
    if (at.getTime() <= Date.now()) throw new BadRequestException({ code: 'REMIND_PAST', message: 'Pick a time that is still ahead' });
    if (at.getTime() > Date.now() + REMIND_MAX_DAYS * DAY) throw new BadRequestException({ code: 'REMIND_FAR', message: 'Pick a time within a year' });
    return this.change(a, dealId, async (tx) => {
      const { rows } = await tx.execute(sql`with d as (${openDeals()} and d.id = ${dealId}) select open, due_date from d`);
      const due = rows[0]?.['open'] ? (rows[0]['due_date'] as string | null) : null;
      if (!due) throw new ConflictException({ code: 'NOTHING_DUE', message: 'There is no payment to follow on this deal now' });
      const set = { remindAt: at, remindDue: due, remindReason: b.reason };
      await tx.insert(dealCollections).values({ dealId, companyId: a.companyId, ...set }).onConflictDoUpdate({ target: dealCollections.dealId, set });
      await this.log(tx, a, dealId, 'REMIND_AGAIN', { at: at.toISOString(), dueDate: due, reason: b.reason });
    });
  }

  /** How much the client must pay before the deal stops asking, from the agreement with the developer. */
  follow(a: CompanyActor, dealId: string, percent: number) {
    return this.change(a, dealId, async (tx) => {
      const [was] = await tx.select({ p: dealCollections.followPercent }).from(dealCollections).where(inArray(dealCollections.dealId, [dealId]));
      await tx.insert(dealCollections).values({ dealId, companyId: a.companyId, followPercent: percent }).onConflictDoUpdate({ target: dealCollections.dealId, set: { followPercent: percent } });
      await this.log(tx, a, dealId, 'FOLLOW_CHANGED', { percent, was: was?.p });
    });
  }
}

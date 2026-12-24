import { Inject, Injectable } from '@nestjs/common';
import { and, asc, count, eq, gte, isNull, sql } from 'drizzle-orm';
import type { ApproverPerson, ApproverState } from '@nova/shared';
import { hasRole } from '../auth/actor';
import type { CompanyActor } from '../auth/decorators';
import { STRUCTURE_MAX } from '../common/page';
import { businessDay } from '../common/time';
import { DB } from '../common/tokens';
import type { Db, DbOrTx } from '../database/db';
import { financeBooks, financeHandovers, financePayments, users } from '../database/schema';
import { NotificationsService } from '../notifications/notifications.service';
import { BooksService } from './books.service';
import { refuse } from './finance.errors';

type Handover = typeof financeHandovers.$inferSelect;

/**
 * Who approves money going out: one named person, not the CEO role, because other logins (a super admin) share that role.
 * Only that person hands it over, for good or for set dates, and never to someone who can write in the books.
 */
@Injectable()
export class ApproverService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly books: BooksService,
    private readonly notify: NotificationsService,
  ) {}

  /** People who may approve: an active CEO login, or this company's GM, without the Finance role here. */
  private async candidates(db: DbOrTx, companyId: string): Promise<ApproverPerson[]> {
    const holds = (role: string) =>
      sql`exists (select 1 from memberships m where m.user_id = ${users.id} and m.company_id = ${companyId} and m.is_active and m.role = ${role})`;
    return db
      .select({ id: users.id, name: users.name })
      .from(users)
      .where(and(eq(users.isActive, true), sql`(${users.groupRole} = 'CEO' or ${holds('GM')})`, sql`not ${holds('FINANCE')}`))
      .orderBy(asc(users.name))
      .limit(STRUCTURE_MAX);
  }

  /** The hand-over that is running or still to come. There is at most one. */
  private async handover(db: DbOrTx, companyId: string): Promise<Handover | null> {
    const [h] = await db
      .select()
      .from(financeHandovers)
      .where(and(eq(financeHandovers.companyId, companyId), isNull(financeHandovers.endedAt), gte(financeHandovers.endDate, businessDay())))
      .orderBy(asc(financeHandovers.startDate))
      .limit(1);
    return h ?? null;
  }

  /** The approver, and the stand-in if one is acting today. Someone who lost the right role no longer counts. */
  async acting(db: DbOrTx, companyId: string): Promise<{ approver: ApproverPerson | null; standIn: ApproverPerson | null; handover: Handover | null; candidates: ApproverPerson[] }> {
    const b = await this.books.find(companyId, db);
    const candidates = await this.candidates(db, companyId);
    const find = (id: string | null | undefined) => candidates.find((c) => c.id === id) ?? null;
    const handover = await this.handover(db, companyId);
    return {
      approver: find(b.approverId),
      standIn: handover && handover.startDate <= businessDay() && handover.fromUserId === b.approverId ? find(handover.toUserId) : null,
      handover,
      candidates,
    };
  }

  /** The right to decide today, or a refusal. Returns who the stand-in stands in for, or null for the approver. */
  async assertCanDecide(db: DbOrTx, a: CompanyActor): Promise<{ standingInFor: string | null }> {
    const { approver, standIn, handover } = await this.acting(db, a.companyId);
    if (approver?.id === a.userId) return { standingInFor: null };
    if (standIn?.id === a.userId) return { standingInFor: handover!.fromUserId };
    refuse('NOT_APPROVER');
  }

  async state(a: CompanyActor): Promise<ApproverState> {
    const { approver, standIn, handover, candidates } = await this.acting(this.db, a.companyId);
    const [p] = await this.db
      .select({ n: count() })
      .from(financePayments)
      .where(and(eq(financePayments.companyId, a.companyId), eq(financePayments.status, 'PENDING')));
    const canHandOver = approver?.id === a.userId;
    const canChoose = !approver && hasRole(a, 'CEO') && candidates.some((c) => c.id === a.userId);
    const to = handover && candidates.find((c) => c.id === handover.toUserId);
    return {
      approver,
      handover: approver && handover && to ? { id: handover.id, to, from: handover.startDate, until: handover.endDate, active: !!standIn } : null,
      canApprove: canHandOver || standIn?.id === a.userId,
      canHandOver,
      canChoose,
      candidates: canHandOver || canChoose ? candidates : [],
      pending: p.n,
    };
  }

  /** Name the approver: a CEO the first time (or when the approver left), and after that only the approver. */
  async set(a: CompanyActor, userId: string): Promise<ApproverState> {
    const to = await this.db.transaction(async (tx) => {
      await this.books.lock(tx, a.companyId);
      const { approver, handover, candidates } = await this.acting(tx, a.companyId);
      const me = candidates.some((c) => c.id === a.userId);
      if (approver ? approver.id !== a.userId : !(hasRole(a, 'CEO') && me)) refuse('NOT_APPROVER');
      const to = candidates.find((c) => c.id === userId) ?? refuse('APPROVER_PERSON');
      if (approver?.id === to.id) return null;
      if (handover) await tx.update(financeHandovers).set({ endedAt: new Date() }).where(eq(financeHandovers.id, handover.id));
      await tx.update(financeBooks).set({ approverId: to.id }).where(eq(financeBooks.companyId, a.companyId));
      await this.books.log(tx, a, 'APPROVER_SET', { person: to.name, was: approver?.name ?? null });
      return to;
    });
    if (to && to.id !== a.userId) await this.tell(a, to.id, null);
    return this.state(a);
  }

  async handOver(a: CompanyActor, b: { toUserId: string; from: string; until: string }): Promise<ApproverState> {
    await this.db.transaction(async (tx) => {
      await this.books.lock(tx, a.companyId);
      const { approver, handover, candidates } = await this.acting(tx, a.companyId);
      if (approver?.id !== a.userId) refuse('NOT_APPROVER');
      if (handover) refuse('HANDOVER_EXISTS');
      if (b.from < businessDay() || b.until < b.from) refuse('HANDOVER_DATES');
      const to = candidates.find((c) => c.id === b.toUserId && c.id !== a.userId) ?? refuse('APPROVER_PERSON');
      await tx.insert(financeHandovers).values({ companyId: a.companyId, fromUserId: a.userId, toUserId: to.id, startDate: b.from, endDate: b.until });
      await this.books.log(tx, a, 'APPROVAL_HANDED', { person: to.name, fromDay: b.from, untilDay: b.until });
    });
    await this.tell(a, b.toUserId, b);
    return this.state(a);
  }

  /** End the hand-over now, or call off one that hasn't started. */
  async takeBack(a: CompanyActor): Promise<ApproverState> {
    await this.db.transaction(async (tx) => {
      await this.books.lock(tx, a.companyId);
      const { approver, handover, candidates } = await this.acting(tx, a.companyId);
      if (approver?.id !== a.userId) refuse('NOT_APPROVER');
      if (!handover) return;
      await tx.update(financeHandovers).set({ endedAt: new Date() }).where(eq(financeHandovers.id, handover.id));
      await this.books.log(tx, a, 'APPROVAL_TAKEN_BACK', { person: candidates.find((c) => c.id === handover.toUserId)?.name ?? '' });
    });
    return this.state(a);
  }

  private tell(a: CompanyActor, userId: string, dates: { from: string; until: string } | null) {
    return this.notify.send([userId], {
      companyId: a.companyId,
      type: 'APPROVAL_HANDED',
      title: `${a.name} asked you to approve payments`,
      body: dates ? `From ${dates.from} to ${dates.until}.` : 'From now on.',
      data: { by: a.name, from: dates?.from ?? null, until: dates?.until ?? null },
    });
  }
}

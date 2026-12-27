import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, gt, isNull, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { addMonths, monthEnd, STARTER_TREE, type AccountPurpose, type AccountType, type BooksItem, type ChequeDirection, type FinanceEventItem, type FinanceEventType, type MonthItem, type Page } from '@nova/shared';
import type { CompanyActor } from '../auth/decorators';
import { keyset, type Key } from '../common/page';
import { addDays, businessDay } from '../common/time';
import { DB } from '../common/tokens';
import type { Db, DbOrTx, Tx } from '../database/db';
import { financeAccounts, financeBooks, financeEntries, financeEvents, users } from '../database/schema';
import { NotificationsService } from '../notifications/notifications.service';
import { OrgService } from '../org/org.service';
import { refuse } from './finance.errors';

export type Books = typeof financeBooks.$inferSelect;
const ROOT_TYPE: Record<string, AccountType> = { '1': 'ASSET', '2': 'LIABILITY', '3': 'EQUITY', '4': 'REVENUE', '5': 'EXPENSE' };
const EVENT_KEYS: Key[] = [{ col: financeEvents.id, dir: 'desc', cast: 'bigint' }];

/** The company's books as a whole: when they start, which months are locked, and who did what. */
@Injectable()
export class BooksService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly org: OrgService,
    private readonly notify: NotificationsService,
  ) {}

  async find(companyId: string, db: DbOrTx = this.db): Promise<Books> {
    const [b] = await db.select().from(financeBooks).where(eq(financeBooks.companyId, companyId));
    return b ?? refuse('NOT_STARTED');
  }

  /** Changes to accounts and months take turns with posting, which holds the same row. */
  async lock(tx: Tx, companyId: string): Promise<Books> {
    const [b] = await tx.select().from(financeBooks).where(eq(financeBooks.companyId, companyId)).for('update');
    return b ?? refuse('NOT_STARTED');
  }

  async log(tx: Tx, a: CompanyActor, type: FinanceEventType, data: FinanceEventItem['data']) {
    await tx.insert(financeEvents).values({ companyId: a.companyId, type, actorId: a.userId, data });
  }

  async get(a: CompanyActor): Promise<{ books: BooksItem | null }> {
    const [b] = await this.db.select().from(financeBooks).where(eq(financeBooks.companyId, a.companyId));
    if (!b) return { books: null };
    const undo = alias(financeEntries, 'undo');
    const [opening] = await this.db
      .select({ id: financeEntries.id })
      .from(financeEntries)
      .leftJoin(undo, eq(undo.reversesEntryId, financeEntries.id))
      .where(and(eq(financeEntries.companyId, a.companyId), eq(financeEntries.source, 'OPENING'), isNull(undo.id)))
      .orderBy(desc(financeEntries.status))
      .limit(1);
    return {
      books: {
        startMonth: b.startDate.slice(0, 7),
        openingDate: addDays(b.startDate, -1),
        lockedThrough: b.lockedThrough,
        openingEntryId: opening?.id ?? null,
        canChangeStart: b.nextEntryNumber === 1 && !b.lockedThrough,
      },
    };
  }

  /** Set the first month. The first time, this also builds the starter tree; later it only moves the start, until something is posted. */
  async start(a: CompanyActor, startMonth: string) {
    const startDate = `${startMonth}-01`;
    await this.db.transaction(async (tx) => {
      const made = await tx.insert(financeBooks).values({ companyId: a.companyId, startDate }).onConflictDoNothing().returning();
      if (made.length) {
        await this.plantTree(tx, a.companyId);
        await this.log(tx, a, 'BOOKS_STARTED', { month: startMonth });
        return;
      }
      const b = await this.lock(tx, a.companyId);
      if (b.startDate === startDate) return;
      if (b.nextEntryNumber > 1 || b.lockedThrough) refuse('ALREADY_USED');
      await tx.update(financeBooks).set({ startDate }).where(eq(financeBooks.companyId, a.companyId));
      // An opening draft keeps to the day before the start.
      await tx
        .update(financeEntries)
        .set({ entryDate: addDays(startDate, -1) })
        .where(and(eq(financeEntries.companyId, a.companyId), eq(financeEntries.source, 'OPENING')));
      await this.log(tx, a, 'START_CHANGED', { from: b.startDate.slice(0, 7), month: startMonth });
    });
    return this.get(a);
  }

  private async plantTree(tx: Tx, companyId: string) {
    const ids = new Map(STARTER_TREE.map((s) => [s.code, crypto.randomUUID()]));
    const parentOf = (code: string) => {
      for (let n = code.length - 1; n > 0; n--) if (ids.has(code.slice(0, n))) return code.slice(0, n);
      return null;
    };
    const groups = new Set(STARTER_TREE.map((s) => parentOf(s.code)));
    await tx.insert(financeAccounts).values(
      STARTER_TREE.map((s) => {
        const parent = parentOf(s.code);
        return {
          id: ids.get(s.code)!,
          companyId,
          parentId: parent ? ids.get(parent)! : null,
          code: s.code,
          nameEn: s.en,
          nameAr: s.ar,
          type: ROOT_TYPE[s.code[0]],
          isLeaf: !groups.has(s.code),
          moneyKind: s.money ?? null,
          cashBox: s.cashBox ?? false,
          purpose: s.purpose ?? null,
        };
      }),
    );
  }

  // ---------- months ----------

  /** Every month from the start to this one, newest first, with what is in it. */
  async months(a: CompanyActor): Promise<MonthItem[]> {
    const b = await this.find(a.companyId);
    const month = sql<string>`to_char(${financeEntries.entryDate}, 'YYYY-MM')`;
    const counts = await this.db
      .select({
        month,
        entries: sql<number>`(count(*) filter (where ${financeEntries.status} = 'POSTED'))::int`,
        drafts: sql<number>`(count(*) filter (where ${financeEntries.status} = 'DRAFT'))::int`,
      })
      .from(financeEntries)
      .where(eq(financeEntries.companyId, a.companyId))
      .groupBy(month);
    const by = new Map(counts.map((c) => [c.month, c]));
    const first = b.startDate.slice(0, 7);
    const today = businessDay();
    const locked = b.lockedThrough?.slice(0, 7) ?? null;
    const next = locked ? addMonths(locked, 1) : first;
    const last = today.slice(0, 7) > first ? today.slice(0, 7) : first;
    const out: MonthItem[] = [];
    for (let m = last; m >= first; m = addMonths(m, -1)) {
      out.push({
        month: m,
        status: locked && m <= locked ? 'LOCKED' : 'OPEN',
        entries: by.get(m)?.entries ?? 0,
        drafts: by.get(m)?.drafts ?? 0,
        canLock: m === next && monthEnd(m) < today,
        canReopen: m === locked,
      });
    }
    return out;
  }

  /** Lock the next month. Nothing dated in it, or before it, can be posted any more. */
  async lockMonth(a: CompanyActor, month: string) {
    await this.db.transaction(async (tx) => {
      const b = await this.lock(tx, a.companyId);
      const next = b.lockedThrough ? addMonths(b.lockedThrough.slice(0, 7), 1) : b.startDate.slice(0, 7);
      if (month !== next) refuse('MONTH_ORDER');
      const end = monthEnd(month);
      if (end >= businessDay()) refuse('MONTH_OPEN');
      const [draft] = await tx
        .select({ id: financeEntries.id })
        .from(financeEntries)
        .where(and(eq(financeEntries.companyId, a.companyId), eq(financeEntries.status, 'DRAFT'), sql`${financeEntries.entryDate} <= ${end}`, b.lockedThrough ? gt(financeEntries.entryDate, b.lockedThrough) : undefined))
        .limit(1);
      if (draft) refuse('MONTH_DRAFTS');
      await tx.update(financeBooks).set({ lockedThrough: end }).where(eq(financeBooks.companyId, a.companyId));
      await this.log(tx, a, 'MONTH_LOCKED', { month });
    });
    return this.months(a);
  }

  /** Reopen the last locked month. The reason stays in the history, which the CEO sees. */
  async reopenMonth(a: CompanyActor, month: string, reason: string) {
    await this.db.transaction(async (tx) => {
      const b = await this.lock(tx, a.companyId);
      if (b.lockedThrough?.slice(0, 7) !== month) refuse('MONTH_ORDER');
      const before = month === b.startDate.slice(0, 7) ? null : monthEnd(addMonths(month, -1));
      await tx.update(financeBooks).set({ lockedThrough: before }).where(eq(financeBooks.companyId, a.companyId));
      await this.log(tx, a, 'MONTH_REOPENED', { month, reason });
    });
    // Amounts the CEO already read can change again.
    const ceo = (await this.org.ceoIds()).filter((id) => id !== a.userId);
    await this.notify.send(ceo, { companyId: a.companyId, type: 'MONTH_REOPENED', title: `${month} was reopened in the books`, body: `${a.name}: ${reason}`, data: { month, by: a.name, reason } });
    return this.months(a);
  }

  /** The account cheques wait in: Cheques received or Cheques given. */
  async chequeAccount(tx: Tx, companyId: string, direction: ChequeDirection): Promise<string> {
    const [acc] = await tx
      .select({ id: financeAccounts.id })
      .from(financeAccounts)
      .where(and(eq(financeAccounts.companyId, companyId), eq(financeAccounts.moneyKind, direction === 'IN' ? 'CHEQUES_IN' : 'CHEQUES_OUT'), eq(financeAccounts.isLeaf, true), eq(financeAccounts.active, true)))
      .orderBy(asc(financeAccounts.code))
      .limit(1);
    return acc?.id ?? refuse('CHEQUE_ACCOUNT');
  }

  /** The account Nova keeps for suppliers, or for staff cash. */
  async accountFor(db: DbOrTx, companyId: string, purpose: AccountPurpose): Promise<string> {
    const [acc] = await db
      .select({ id: financeAccounts.id })
      .from(financeAccounts)
      .where(and(eq(financeAccounts.companyId, companyId), eq(financeAccounts.purpose, purpose)));
    return acc?.id ?? refuse('NOT_STARTED');
  }

  // ---------- history ----------

  async events(a: CompanyActor, q: { limit?: number; cursor?: string }): Promise<Page<FinanceEventItem>> {
    const k = keyset(EVENT_KEYS, q, {});
    const rows = await this.db
      .select({ id: financeEvents.id, type: financeEvents.type, actorName: users.name, at: financeEvents.createdAt, data: financeEvents.data, ...k.select })
      .from(financeEvents)
      .innerJoin(users, eq(users.id, financeEvents.actorId))
      .where(and(eq(financeEvents.companyId, a.companyId), k.where))
      .orderBy(...k.orderBy)
      .limit(k.limit);
    return k.page(rows, (r) => ({ id: String(r.id), type: r.type, actorName: r.actorName, at: r.at.toISOString(), data: r.data }));
  }
}

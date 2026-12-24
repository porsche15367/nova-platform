import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, eq, ilike, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { ChequeDetail, ChequeDirection, ChequeInput, ChequeItem, ChequeStatus, ChequeSummary, Page } from '@nova/shared';
import type { CompanyActor } from '../auth/decorators';
import { keyset, type Key } from '../common/page';
import { addDays, businessDay } from '../common/time';
import { DB } from '../common/tokens';
import type { Db, Tx } from '../database/db';
import { financeAccounts, financeCheques, financeEntries, financePayments, users } from '../database/schema';
import { BooksService } from './books.service';
import { EntriesService } from './entries.service';
import { asRefusal, refuse } from './finance.errors';

type Cheque = typeof financeCheques.$inferSelect;
/** What waits comes first due, first shown; the rest newest first. */
const SOONEST: Key[] = [
  { col: financeCheques.dueDate, dir: 'asc', cast: 'date' },
  { col: financeCheques.id, dir: 'asc', cast: 'uuid' },
];
const NEWEST: Key[] = [
  { col: financeCheques.since, dir: 'desc', cast: 'date' },
  { col: financeCheques.id, dir: 'desc', cast: 'uuid' },
];
const REMIND_MAX_MS = 366 * 86_400_000;
const from = alias(financeAccounts, 'from_account');
const bank = alias(financeAccounts, 'bank_account');
const CLASHES = { finance_cheques_in_uq: 'CHEQUE_TAKEN', finance_cheques_out_uq: 'CHEQUE_TAKEN', finance_entries_reverses_uq: 'REVERSED' } as const;

/**
 * Cheques received and given, from the day they change hands until they clear or bounce. Every step is an entry that names
 * the cheque, so the cheque and the books can't disagree. Nova's own cheques begin as approved payments (PaymentsService).
 */
@Injectable()
export class ChequesService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly books: BooksService,
    private readonly entries: EntriesService,
  ) {}

  private select<X extends Parameters<typeof this.db.select>[0]>(extra: X) {
    return this.db
      .select({
        cheque: financeCheques,
        from: { id: from.id, code: from.code, nameEn: from.nameEn, nameAr: from.nameAr },
        bankAccount: { id: bank.id, code: bank.code, nameEn: bank.nameEn, nameAr: bank.nameAr },
        ...extra,
      })
      .from(financeCheques)
      .leftJoin(from, eq(from.id, financeCheques.fromAccountId))
      .leftJoin(bank, eq(bank.id, financeCheques.bankAccountId));
  }

  async list(a: CompanyActor, q: { direction?: ChequeDirection; status?: ChequeStatus; q?: string; limit?: number; cursor?: string }): Promise<Page<ChequeItem>> {
    const k = keyset(q.status === 'WAITING' ? SOONEST : NEWEST, q, { direction: q.direction, status: q.status, q: q.q });
    const text = q.q?.trim().replace(/^#/, '').replace(/[%_\\]/g, '');
    const rows = await this.select(k.select)
      .where(
        and(
          eq(financeCheques.companyId, a.companyId),
          q.direction ? eq(financeCheques.direction, q.direction) : undefined,
          q.status ? eq(financeCheques.status, q.status) : undefined,
          text ? or(ilike(financeCheques.number, `%${text}%`), ilike(financeCheques.party, `%${text}%`), ilike(financeCheques.bank, `%${text}%`)) : undefined,
          k.where,
        ),
      )
      .orderBy(...k.orderBy)
      .limit(k.limit);
    return k.page(rows, (r) => toItem(r.cheque, r.bankAccount));
  }

  async summary(a: CompanyActor): Promise<ChequeSummary> {
    const rows = await this.db
      .select({
        direction: financeCheques.direction,
        waiting: sql<number>`count(*)::int`,
        amount: sql<number>`sum(${financeCheques.amount})`.mapWith(Number),
        due: sql<number>`(count(*) filter (where ${financeCheques.dueDate} <= ${businessDay()}))::int`,
      })
      .from(financeCheques)
      .where(and(eq(financeCheques.companyId, a.companyId), eq(financeCheques.status, 'WAITING')))
      .groupBy(financeCheques.direction);
    const of = (d: ChequeDirection) => {
      const r = rows.find((x) => x.direction === d);
      return { waiting: r?.waiting ?? 0, amount: r?.amount ?? 0, due: r?.due ?? 0 };
    };
    return { IN: of('IN'), OUT: of('OUT') };
  }

  async get(a: CompanyActor, id: string): Promise<ChequeDetail> {
    const [r] = await this.select({ paymentNumber: financePayments.number })
      .leftJoin(financePayments, eq(financePayments.id, financeCheques.paymentId))
      .where(and(eq(financeCheques.id, id), eq(financeCheques.companyId, a.companyId)));
    if (!r) throw new NotFoundException('Cheque not found');
    const c = r.cheque;
    const steps = await this.db
      .select({ entryId: financeEntries.id, number: financeEntries.number, step: financeEntries.chequeStep, date: financeEntries.entryDate, memo: financeEntries.memo, byName: users.name })
      .from(financeEntries)
      .innerJoin(users, eq(users.id, financeEntries.createdBy))
      .where(and(eq(financeEntries.chequeId, id), eq(financeEntries.status, 'POSTED')))
      .orderBy(asc(financeEntries.number));
    return {
      ...toItem(c, r.bankAccount),
      fromAccount: r.from,
      opening: c.opening,
      payment: c.paymentId ? { id: c.paymentId, number: r.paymentNumber! } : null,
      steps: steps.map((s) => ({ ...s, number: s.number!, step: s.step! })),
      canUndo: canUndo(c, steps.at(-1)?.step ?? null),
    };
  }

  /** A cheque someone gave Nova, or one already waiting when the books started, which the opening balances count. */
  async add(a: CompanyActor, b: ChequeInput): Promise<{ id: string }> {
    if (b.direction === 'OUT' && !b.opening) refuse('NEEDS_APPROVAL');
    return asRefusal(
      () =>
        this.db.transaction(async (tx) => {
          const books = await this.books.lock(tx, a.companyId);
          const date = b.opening ? addDays(books.startDate, -1) : (b.date ?? businessDay());
          if (date > businessDay()) refuse('PAID_FUTURE');
          let bankName = b.bank;
          if (b.direction === 'OUT') {
            const [acc] = await tx.select().from(financeAccounts).where(and(eq(financeAccounts.id, b.bankAccountId ?? a.companyId), eq(financeAccounts.companyId, a.companyId)));
            if (!acc) refuse('CHEQUE_ACCOUNT');
            bankName = acc.nameEn;
          }
          const [c] = await tx
            .insert(financeCheques)
            .values({
              companyId: a.companyId,
              direction: b.direction,
              status: b.opening ? 'WAITING' : 'NEW',
              opening: b.opening,
              number: b.number,
              bank: bankName,
              party: b.party,
              amount: b.amount,
              dueDate: b.dueDate,
              holdAccountId: await this.books.chequeAccount(tx, a.companyId, b.direction),
              fromAccountId: await this.account(tx, a, b.fromAccountId),
              bankAccountId: b.direction === 'OUT' ? b.bankAccountId : null,
              since: date,
              createdBy: a.userId,
            })
            .returning();
          if (!b.opening) await this.entries.bookCheque(tx, a, { id: c.id, step: 'TAKE', date, memo: label(c) });
          return { id: c.id };
        }),
      CLASHES,
    );
  }

  private async account(tx: Tx, a: CompanyActor, id: string): Promise<string> {
    const [acc] = await tx.select().from(financeAccounts).where(and(eq(financeAccounts.id, id), eq(financeAccounts.companyId, a.companyId)));
    if (!acc?.isLeaf) refuse('NOT_LEAF');
    if (!acc.active) refuse('CLOSED_ACCOUNT');
    return acc.id;
  }

  /** The books first, then the cheque: the same order as posting. */
  private async change(a: CompanyActor, id: string, work: (tx: Tx, c: Cheque) => Promise<unknown>): Promise<ChequeDetail> {
    await asRefusal(
      () =>
        this.db.transaction(async (tx) => {
          await this.books.lock(tx, a.companyId);
          const [c] = await tx
            .select()
            .from(financeCheques)
            .where(and(eq(financeCheques.id, id), eq(financeCheques.companyId, a.companyId)))
            .for('update');
          if (!c) throw new NotFoundException('Cheque not found');
          await work(tx, c);
        }),
      CLASHES,
    );
    return this.get(a, id);
  }

  /** The bank paid it. One Nova received says which account the money landed in. */
  clear(a: CompanyActor, id: string, b: { date: string; bankAccountId?: string | null }) {
    return this.change(a, id, async (tx, c) => {
      if (c.status !== 'WAITING') refuse('CHEQUE_STATE');
      if (b.date > businessDay()) refuse('PAID_FUTURE');
      if (c.direction === 'IN') {
        if (!b.bankAccountId) refuse('CHEQUE_ACCOUNT');
        await tx.update(financeCheques).set({ bankAccountId: b.bankAccountId }).where(eq(financeCheques.id, id));
      }
      await this.entries.bookCheque(tx, a, { id, step: 'CLEAR', date: b.date, memo: label(c) });
    });
  }

  /** Bounced, or handed back unpaid: what it settled is owed again. A new cheque from Nova is a new payment, so it is approved again. */
  bounce(a: CompanyActor, id: string, b: { date: string; reason: string }) {
    return this.change(a, id, async (tx, c) => {
      if (c.status !== 'WAITING' && c.status !== 'PASSED') refuse('CHEQUE_STATE');
      if (b.date > businessDay()) refuse('PAID_FUTURE');
      await this.entries.bookCheque(tx, a, { id, step: 'BOUNCE', date: b.date, memo: `${label(c)}: ${b.reason}` });
    });
  }

  /** Take back the last step, for a mistake or a bounced cheque put in the bank again. */
  undo(a: CompanyActor, id: string, reason: string) {
    return this.change(a, id, async (tx, c) => {
      if (!c.lastEntryId) {
        if (!canUndo(c, null)) refuse('CHEQUE_STATE');
        await tx.update(financeCheques).set({ status: 'CANCELLED' }).where(eq(financeCheques.id, id));
        return;
      }
      const [last] = await tx.select({ step: financeEntries.chequeStep }).from(financeEntries).where(eq(financeEntries.id, c.lastEntryId));
      if (!canUndo(c, last.step)) refuse('CHEQUE_STATE');
      await this.entries.reverseIn(tx, a, c.lastEntryId, { date: businessDay(), reason: `${label(c)}: ${reason}`, chequeId: id });
    });
  }

  remind(a: CompanyActor, id: string, b: { at: string; reason: string }) {
    const at = new Date(b.at);
    const ahead = at.getTime() - Date.now();
    if (ahead <= 0 || ahead > REMIND_MAX_MS) throw new BadRequestException('Pick a time that is still ahead, within a year');
    return this.change(a, id, async (tx, c) => {
      if (c.status !== 'WAITING') refuse('CHEQUE_STATE');
      await tx.update(financeCheques).set({ remindAt: at, remindReason: b.reason }).where(eq(financeCheques.id, id));
    });
  }
}

/** The same steps the database lets an UNDO take back (0022_cheque_rules.sql). */
function canUndo(c: Cheque, last: ChequeDetail['steps'][number]['step'] | null): boolean {
  if (!last) return c.opening && c.status === 'WAITING';
  return (c.status === 'CLEARED' && last === 'CLEAR') || (c.status === 'BOUNCED' && c.direction === 'IN' && !c.paymentId) || (c.status === 'WAITING' && last === 'TAKE');
}

const label = (c: Cheque) => `Cheque ${c.number}, ${c.party}`;

function toItem(c: Cheque, bankAccount: ChequeItem['bankAccount']): ChequeItem {
  return {
    id: c.id,
    direction: c.direction,
    status: c.status,
    number: c.number,
    bank: c.bank,
    party: c.party,
    amount: c.amount,
    dueDate: c.dueDate,
    due: c.status === 'WAITING' && c.dueDate <= businessDay(),
    since: c.since,
    remind: c.remindAt ? { at: c.remindAt.toISOString(), reason: c.remindReason ?? '' } : null,
    bankAccount,
  };
}

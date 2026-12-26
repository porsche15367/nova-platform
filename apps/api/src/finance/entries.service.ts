import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, eq, exists, ilike, inArray, or, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { monthEnd, type EntryDetail, type EntryInput, type EntryItem, type EntryStatus, type Page, type ShareRole } from '@nova/shared';
import type { CompanyActor } from '../auth/decorators';
import { keyset, type Key } from '../common/page';
import { addDays, businessDay } from '../common/time';
import { DB } from '../common/tokens';
import type { Db, DbOrTx, Tx } from '../database/db';
import { commissionShares, financeAccounts, financeEntries, financeLines, financePayments, users } from '../database/schema';
import { BooksService } from './books.service';
import { asRefusal, refuse } from './finance.errors';

const KEYS: Key[] = [
  { col: financeEntries.entryDate, dir: 'desc', cast: 'date' },
  { col: financeEntries.createdAt, dir: 'desc', cast: 'timestamptz' },
  { col: financeEntries.id, dir: 'desc', cast: 'uuid' },
];
const author = alias(users, 'author');
const poster = alias(users, 'poster');
const undone = alias(financeEntries, 'undone');
const undo = alias(financeEntries, 'undo');
const behind = alias(financePayments, 'behind');

const COLUMNS = {
  id: financeEntries.id,
  number: financeEntries.number,
  date: financeEntries.entryDate,
  memo: financeEntries.memo,
  status: financeEntries.status,
  source: financeEntries.source,
  total: sql<string>`(select coalesce(sum(l.amount) filter (where l.amount > 0), 0) from finance_lines l where l.entry_id = ${financeEntries.id})`,
  createdByName: author.name,
  createdAt: financeEntries.createdAt,
  postedByName: poster.name,
  postedAt: financeEntries.postedAt,
  undoneId: undone.id,
  undoneNumber: undone.number,
  undoId: undo.id,
  undoNumber: undo.number,
  paymentId: behind.id,
  paymentNumber: behind.number,
  chequeId: financeEntries.chequeId,
  invoiceId: financeEntries.invoiceId,
  settlesId: financeEntries.settlesId,
  commissionDealId: sql<string | null>`(select deal_id from commission_parts cp where cp.id = coalesce(${financeEntries.commissionPartId}, ${financeEntries.sharePartId}, ${financeEntries.vatPartId}))`,
  payrollMonth: sql<string | null>`(select month from payroll_runs pr where pr.id = ${financeEntries.payrollRunId})`,
};

/** Journal entries: drafts that can change, and posted ones that never do. */
@Injectable()
export class EntriesService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly books: BooksService,
  ) {}

  private select<X extends Record<string, SQL<string | null>>>(db: DbOrTx, extra: X) {
    return db
      .select({ ...COLUMNS, ...extra })
      .from(financeEntries)
      .innerJoin(author, eq(author.id, financeEntries.createdBy))
      .leftJoin(poster, eq(poster.id, financeEntries.postedBy))
      .leftJoin(undone, eq(undone.id, financeEntries.reversesEntryId))
      .leftJoin(undo, eq(undo.reversesEntryId, financeEntries.id))
      .leftJoin(behind, eq(behind.id, financeEntries.paymentId));
  }

  async list(a: CompanyActor, q: { status?: EntryStatus; q?: string; accountId?: string; limit?: number; cursor?: string }): Promise<Page<EntryItem>> {
    const k = keyset(KEYS, q, { status: q.status, q: q.q, accountId: q.accountId });
    const text = q.q?.trim().replace(/^#/, '').replace(/[%_\\]/g, '');
    const rows = await this.select(this.db, k.select)
      .where(
        and(
          eq(financeEntries.companyId, a.companyId),
          q.status ? eq(financeEntries.status, q.status) : undefined,
          text ? or(ilike(financeEntries.memo, `%${text}%`), sql`${financeEntries.number}::text = ${text}`) : undefined,
          q.accountId
            ? exists(this.db.select({ one: sql`1` }).from(financeLines).where(and(eq(financeLines.entryId, financeEntries.id), eq(financeLines.accountId, q.accountId))))
            : undefined,
          k.where,
        ),
      )
      .orderBy(...k.orderBy)
      .limit(k.limit);
    return k.page(rows, toItem);
  }

  async get(a: CompanyActor, id: string): Promise<EntryDetail> {
    const [e] = await this.select(this.db, {}).where(and(eq(financeEntries.id, id), eq(financeEntries.companyId, a.companyId)));
    if (!e) throw new NotFoundException('Entry not found');
    const lines = await this.db
      .select({
        id: financeLines.id,
        accountId: financeLines.accountId,
        accountCode: financeAccounts.code,
        accountNameEn: financeAccounts.nameEn,
        accountNameAr: financeAccounts.nameAr,
        amount: financeLines.amount,
        memo: financeLines.memo,
      })
      .from(financeLines)
      .innerJoin(financeAccounts, eq(financeAccounts.id, financeLines.accountId))
      .where(eq(financeLines.entryId, id))
      .orderBy(asc(financeLines.position));
    return { ...toItem(e), lines };
  }

  private async writeLines(tx: Tx, companyId: string, entryId: string, lines: EntryInput['lines']) {
    const ids = [...new Set(lines.map((l) => l.accountId))];
    const found = await tx
      .select({ id: financeAccounts.id, isLeaf: financeAccounts.isLeaf })
      .from(financeAccounts)
      .where(and(eq(financeAccounts.companyId, companyId), inArray(financeAccounts.id, ids)));
    if (found.length !== ids.length || found.some((f) => !f.isLeaf)) refuse('NOT_LEAF');
    await tx.insert(financeLines).values(lines.map((l, position) => ({ companyId, entryId, accountId: l.accountId, amount: l.amount, memo: l.memo || null, position })));
  }

  /** Save a draft. It may be unfinished; every rule is checked when it is posted. */
  async create(a: CompanyActor, b: EntryInput): Promise<{ id: string }> {
    const books = await this.books.find(a.companyId);
    return asRefusal(
      () =>
        this.db.transaction(async (tx) => {
          const [e] = await tx
            .insert(financeEntries)
            .values({
              companyId: a.companyId,
              entryDate: b.opening ? addDays(books.startDate, -1) : b.date,
              memo: b.memo,
              source: b.opening ? 'OPENING' : 'MANUAL',
              createdBy: a.userId,
            })
            .returning({ id: financeEntries.id });
          await this.writeLines(tx, a.companyId, e.id, b.lines);
          return e;
        }),
      { finance_lines_account_fk: 'NOT_LEAF' },
    );
  }

  private async lockDraft(tx: Tx, a: CompanyActor, id: string) {
    const [e] = await tx
      .select()
      .from(financeEntries)
      .where(and(eq(financeEntries.id, id), eq(financeEntries.companyId, a.companyId)))
      .for('update');
    if (!e) throw new NotFoundException('Entry not found');
    if (e.status === 'POSTED') refuse('POSTED');
    return e;
  }

  async update(a: CompanyActor, id: string, b: EntryInput) {
    await asRefusal(
      () =>
        this.db.transaction(async (tx) => {
          const e = await this.lockDraft(tx, a, id);
          await tx
            .update(financeEntries)
            .set({ memo: b.memo, entryDate: e.source === 'OPENING' ? undefined : b.date })
            .where(eq(financeEntries.id, id));
          await tx.delete(financeLines).where(eq(financeLines.entryId, id));
          await this.writeLines(tx, a.companyId, id, b.lines);
        }),
      { finance_lines_account_fk: 'NOT_LEAF' },
    );
    return { ok: true };
  }

  async remove(a: CompanyActor, id: string) {
    await this.db.transaction(async (tx) => {
      await this.lockDraft(tx, a, id);
      await tx.delete(financeEntries).where(eq(financeEntries.id, id));
    });
    return { ok: true };
  }

  /** The database checks every rule and gives the number as the status changes (0015_finance_rules.sql). */
  private async markPosted(tx: Tx, a: CompanyActor, id: string): Promise<number> {
    const [r] = await tx
      .update(financeEntries)
      .set({ status: 'POSTED', postedBy: a.userId, postedAt: new Date() })
      .where(eq(financeEntries.id, id))
      .returning({ number: financeEntries.number });
    return r.number!;
  }

  /** Dates run up to the end of the current month: a later one is nearly always a typing mistake. */
  private assertDate(date: string) {
    if (date > monthEnd(businessDay().slice(0, 7))) refuse('FUTURE');
  }

  async post(a: CompanyActor, id: string): Promise<{ number: number }> {
    return asRefusal(() =>
      this.db.transaction(async (tx) => {
        const e = await this.lockDraft(tx, a, id);
        this.assertDate(e.entryDate);
        const number = await this.markPosted(tx, a, id);
        await this.books.log(tx, a, 'ENTRY_POSTED', { entryId: id, number, memo: e.memo, opening: e.source === 'OPENING' });
        return { number };
      }),
    );
  }

  /** Undo a posted entry with its exact opposite, linked both ways. Neither ever disappears. */
  async reverse(a: CompanyActor, id: string, b: { date: string; reason: string }): Promise<{ id: string; number: number }> {
    return this.db.transaction(async (tx) => {
      const [e] = await tx.select({ chequeId: financeEntries.chequeId }).from(financeEntries).where(and(eq(financeEntries.id, id), eq(financeEntries.companyId, a.companyId)));
      if (e?.chequeId) refuse('NEEDS_CHEQUE');
      return this.reverseIn(tx, a, id, b);
    });
  }

  /** The reversal itself. One that takes money out names the approved payment that allows it; one on a cheque names the cheque. */
  async reverseIn(tx: Tx, a: CompanyActor, id: string, b: { date: string; reason: string; paymentId?: string; chequeId?: string }): Promise<{ id: string; number: number }> {
    return asRefusal(
      async () => {
        const [e] = await tx.select().from(financeEntries).where(and(eq(financeEntries.id, id), eq(financeEntries.companyId, a.companyId)));
        if (!e) throw new NotFoundException('Entry not found');
        if (e.status !== 'POSTED' || e.source === 'REVERSAL') refuse('REVERSAL');
        const date = e.source === 'OPENING' ? e.entryDate : b.date;
        this.assertDate(date);
        const [r] = await tx
          .insert(financeEntries)
          .values({ companyId: a.companyId, entryDate: date, memo: b.reason, source: 'REVERSAL', reversesEntryId: id, paymentId: b.paymentId, chequeId: b.chequeId, chequeStep: b.chequeId ? 'UNDO' : null, createdBy: a.userId })
          .returning({ id: financeEntries.id });
        await tx.execute(sql`
          insert into finance_lines (company_id, entry_id, account_id, position, amount, memo)
          select company_id, ${r.id}, account_id, position, -amount, memo from finance_lines where entry_id = ${id}`);
        const number = await this.markPosted(tx, a, r.id);
        await this.books.log(tx, a, 'ENTRY_REVERSED', { entryId: id, number: e.number, by: number, reason: b.reason });
        return { id: r.id, number };
      },
      { finance_entries_reverses_uq: 'REVERSED' },
    );
  }

  /** Book a cheque's next step. The lines come from the cheque itself (finance_cheque_lines), and the database checks them again. */
  async bookCheque(tx: Tx, a: CompanyActor, c: { id: string; step: 'TAKE' | 'CLEAR' | 'BOUNCE'; date: string; memo: string }): Promise<{ id: string; number: number }> {
    this.assertDate(c.date);
    const [e] = await tx
      .insert(financeEntries)
      .values({ companyId: a.companyId, entryDate: c.date, memo: c.memo, source: 'CHEQUE', chequeId: c.id, chequeStep: c.step, createdBy: a.userId })
      .returning({ id: financeEntries.id });
    await tx.execute(sql`
      insert into finance_lines (company_id, entry_id, account_id, position, amount)
      select ${a.companyId}, ${e.id}, account_id, row_number() over (order by amount desc) - 1, amount from finance_cheque_lines(${c.id}, ${c.step})`);
    const number = await this.markPosted(tx, a, e.id);
    await this.books.log(tx, a, 'ENTRY_POSTED', { entryId: e.id, number, memo: c.memo, opening: false });
    return { id: e.id, number };
  }

  /** Book a supplier's invoice. The database checks the lines against it. */
  async bookInvoice(tx: Tx, a: CompanyActor, i: { id: string; date: string; memo: string; lines: EntryInput['lines'] }): Promise<{ id: string; number: number }> {
    this.assertDate(i.date);
    const [e] = await tx
      .insert(financeEntries)
      .values({ companyId: a.companyId, entryDate: i.date, memo: i.memo, source: 'INVOICE', invoiceId: i.id, createdBy: a.userId })
      .returning({ id: financeEntries.id });
    await this.writeLines(tx, a.companyId, e.id, i.lines);
    const number = await this.markPosted(tx, a, e.id);
    await this.books.log(tx, a, 'ENTRY_POSTED', { entryId: e.id, number, memo: i.memo, opening: false });
    return { id: e.id, number };
  }

  /** Book a part of a commission as earned, or money a developer paid of it. The database checks it against the part. */
  async bookCommission(tx: Tx, a: CompanyActor, c: { partId?: string; date: string; memo: string; lines: EntryInput['lines'] }): Promise<{ id: string; number: number }> {
    this.assertDate(c.date);
    const [e] = await tx
      .insert(financeEntries)
      .values({ companyId: a.companyId, entryDate: c.date, memo: c.memo, source: c.partId ? 'COMMISSION' : 'RECEIPT', commissionPartId: c.partId, createdBy: a.userId })
      .returning({ id: financeEntries.id });
    await this.writeLines(tx, a.companyId, e.id, c.lines);
    const number = await this.markPosted(tx, a, e.id);
    await this.books.log(tx, a, 'ENTRY_POSTED', { entryId: e.id, number, memo: c.memo, opening: false });
    return { id: e.id, number };
  }

  /** Book the VAT on a part that is earned. The database puts it on the part. */
  async bookVat(tx: Tx, a: CompanyActor, v: { partId: string; date: string; memo: string; lines: EntryInput['lines'] }): Promise<{ id: string; number: number }> {
    this.assertDate(v.date);
    const [e] = await tx
      .insert(financeEntries)
      .values({ companyId: a.companyId, entryDate: v.date, memo: v.memo, source: 'VAT', vatPartId: v.partId, createdBy: a.userId })
      .returning({ id: financeEntries.id });
    await this.writeLines(tx, a.companyId, e.id, v.lines);
    const number = await this.markPosted(tx, a, e.id);
    await this.books.log(tx, a, 'ENTRY_POSTED', { entryId: e.id, number, memo: v.memo, opening: false });
    return { id: e.id, number };
  }

  /** Book what the team earned of a part. The database checks it against each person's share. */
  async bookShare(tx: Tx, a: CompanyActor, s: { partId: string; date: string; memo: string; lines: EntryInput['lines']; people: Array<{ userId: string; role: ShareRole; percent: number; usual: number | null; amount: number }> }): Promise<{ id: string; number: number }> {
    this.assertDate(s.date);
    const [e] = await tx
      .insert(financeEntries)
      .values({ companyId: a.companyId, entryDate: s.date, memo: s.memo, source: 'SHARE', sharePartId: s.partId, createdBy: a.userId })
      .returning({ id: financeEntries.id });
    await tx.insert(commissionShares).values(s.people.map((p) => ({ ...p, entryId: e.id, partId: s.partId, companyId: a.companyId })));
    await this.writeLines(tx, a.companyId, e.id, s.lines);
    const number = await this.markPosted(tx, a, e.id);
    await this.books.log(tx, a, 'ENTRY_POSTED', { entryId: e.id, number, memo: s.memo, opening: false });
    return { id: e.id, number };
  }

  /** Book a month of salaries once the CEO approved it. The database checks it against the payslips. */
  async bookPayroll(tx: Tx, a: CompanyActor, p: { runId: string; date: string; memo: string; lines: EntryInput['lines'] }): Promise<{ id: string; number: number }> {
    this.assertDate(p.date);
    const [e] = await tx
      .insert(financeEntries)
      .values({ companyId: a.companyId, entryDate: p.date, memo: p.memo, source: 'PAYROLL', payrollRunId: p.runId, createdBy: a.userId })
      .returning({ id: financeEntries.id });
    await this.writeLines(tx, a.companyId, e.id, p.lines);
    const number = await this.markPosted(tx, a, e.id);
    await this.books.log(tx, a, 'ENTRY_POSTED', { entryId: e.id, number, memo: p.memo, opening: false });
    return { id: e.id, number };
  }

  /** Book what became of staff cash. The database takes it off what the person holds. */
  async bookSettlement(tx: Tx, a: CompanyActor, s: { paymentId: string; date: string; memo: string; lines: EntryInput['lines'] }): Promise<{ id: string; number: number }> {
    const [e] = await tx
      .insert(financeEntries)
      .values({ companyId: a.companyId, entryDate: s.date, memo: s.memo, source: 'SETTLEMENT', settlesId: s.paymentId, createdBy: a.userId })
      .returning({ id: financeEntries.id });
    await this.writeLines(tx, a.companyId, e.id, s.lines);
    const number = await this.markPosted(tx, a, e.id);
    await this.books.log(tx, a, 'ENTRY_POSTED', { entryId: e.id, number, memo: s.memo, opening: false });
    return { id: e.id, number };
  }

  /** Book an approved payment as it is paid. The database checks it against the approval. */
  async bookPayment(tx: Tx, a: CompanyActor, p: { id: string; date: string; memo: string; lines: EntryInput['lines'] }): Promise<{ id: string; number: number }> {
    const [e] = await tx
      .insert(financeEntries)
      .values({ companyId: a.companyId, entryDate: p.date, memo: p.memo, source: 'PAYMENT', paymentId: p.id, createdBy: a.userId })
      .returning({ id: financeEntries.id });
    await this.writeLines(tx, a.companyId, e.id, p.lines);
    const number = await this.markPosted(tx, a, e.id);
    await this.books.log(tx, a, 'ENTRY_POSTED', { entryId: e.id, number, memo: p.memo, opening: false });
    return { id: e.id, number };
  }
}

type Row = {
  [K in keyof typeof COLUMNS]: unknown;
} & { id: string; number: number | null; date: string; memo: string; status: EntryStatus; source: EntryItem['source']; total: string; createdByName: string; createdAt: Date; postedByName: string | null; postedAt: Date | null; undoneId: string | null; undoneNumber: number | null; undoId: string | null; undoNumber: number | null; paymentId: string | null; paymentNumber: number | null; chequeId: string | null; invoiceId: string | null; settlesId: string | null; commissionDealId: string | null; payrollMonth: string | null };

function toItem(r: Row): EntryItem {
  return {
    id: r.id,
    number: r.number,
    date: r.date,
    memo: r.memo,
    status: r.status,
    source: r.source,
    total: Number(r.total),
    createdByName: r.createdByName,
    createdAt: r.createdAt.toISOString(),
    postedByName: r.postedByName,
    postedAt: r.postedAt?.toISOString() ?? null,
    reverses: r.undoneId ? { id: r.undoneId, number: r.undoneNumber! } : null,
    reversedBy: r.undoId ? { id: r.undoId, number: r.undoNumber! } : null,
    payment: r.paymentId ? { id: r.paymentId, number: r.paymentNumber! } : null,
    chequeId: r.chequeId,
    invoiceId: r.invoiceId,
    settlesId: r.settlesId,
    commissionDealId: r.commissionDealId,
    payrollMonth: r.payrollMonth,
  };
}

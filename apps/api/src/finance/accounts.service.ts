import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, eq, gte, lt, lte, sql } from 'drizzle-orm';
import { monthEnd, type AccountInput, type AccountItem, type AccountStatement, type TrialBalance, type TrialBalanceRow } from '@nova/shared';
import type { CompanyActor } from '../auth/decorators';
import { STRUCTURE_MAX, warnIfCapped } from '../common/page';
import { DB } from '../common/tokens';
import type { Db, DbOrTx } from '../database/db';
import { financeAccounts, financeEntries, financeLines, financeMonthTotals, financePaymentLines, financePayments } from '../database/schema';
import { BooksService } from './books.service';
import { asRefusal, refuse } from './finance.errors';

type Account = typeof financeAccounts.$inferSelect;
const STATEMENT_PAGE = 100;

/** The tree: groups that add up, and leaves that take entries. */
@Injectable()
export class AccountsService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly books: BooksService,
  ) {}

  private async all(companyId: string, db: DbOrTx = this.db): Promise<Account[]> {
    const rows = await db.select().from(financeAccounts).where(eq(financeAccounts.companyId, companyId)).orderBy(asc(financeAccounts.code)).limit(STRUCTURE_MAX);
    return warnIfCapped(rows, 'Finance accounts');
  }

  private async one(db: DbOrTx, companyId: string, id: string): Promise<Account> {
    const [r] = await db.select().from(financeAccounts).where(and(eq(financeAccounts.id, id), eq(financeAccounts.companyId, companyId)));
    if (!r) throw new NotFoundException('Account not found');
    return r;
  }

  async list(a: CompanyActor): Promise<AccountItem[]> {
    await this.books.find(a.companyId);
    const rows = await this.all(a.companyId);
    const totals = await this.db
      .select({ id: financeMonthTotals.accountId, sum: sql<string>`sum(${financeMonthTotals.debit} - ${financeMonthTotals.credit})` })
      .from(financeMonthTotals)
      .where(eq(financeMonthTotals.companyId, a.companyId))
      .groupBy(financeMonthTotals.accountId);
    const used = await this.db
      .select({ id: financeAccounts.id })
      .from(financeAccounts)
      .where(and(eq(financeAccounts.companyId, a.companyId), 
          sql`(exists (select 1 from ${financeLines} where ${financeLines.accountId} = ${financeAccounts.id})
            or exists (select 1 from ${financePaymentLines} where ${financePaymentLines.accountId} = ${financeAccounts.id})
            or exists (select 1 from ${financePayments} where ${financePayments.moneyAccountId} = ${financeAccounts.id}))`,
        ));
    const usedIds = new Set(used.map((u) => u.id));
    const [balance] = rollUp(rows, [new Map(totals.map((t) => [t.id, Number(t.sum)]))]);
    return rows.map((r) => ({
      id: r.id,
      parentId: r.parentId,
      code: r.code,
      nameEn: r.nameEn,
      nameAr: r.nameAr,
      type: r.type,
      isLeaf: r.isLeaf,
      moneyKind: r.moneyKind,
      active: r.active,
      used: usedIds.has(r.id) || !!r.purpose,
      purpose: r.purpose,
      balance: balance.get(r.id)!,
    }));
  }

  /** Add an account. An unused leaf becomes a group to hold it; one with entries can't. */
  async create(a: CompanyActor, input: AccountInput): Promise<{ id: string }> {
    return asRefusal(
      () =>
        this.db.transaction(async (tx) => {
          await this.books.lock(tx, a.companyId);
          const parent = await this.one(tx, a.companyId, input.parentId);
          if (!parent.active) refuse('CLOSED_ACCOUNT');
          if (parent.purpose) refuse('SYSTEM_ACCOUNT');
          if (parent.isLeaf) await tx.update(financeAccounts).set({ isLeaf: false }).where(eq(financeAccounts.id, parent.id));
          const code = input.code ?? nextCode(parent.code, (await this.all(a.companyId, tx)).map((x) => x.code));
          checkCode(code, parent.code);
          const [row] = await tx
            .insert(financeAccounts)
            .values({
              companyId: a.companyId,
              parentId: parent.id,
              code,
              nameEn: input.nameEn,
              nameAr: input.nameAr,
              type: parent.type,
              isLeaf: input.isLeaf,
              moneyKind: parent.moneyKind,
            })
            .returning({ id: financeAccounts.id });
          await this.books.log(tx, a, 'ACCOUNT_ADDED', { code, nameEn: input.nameEn, nameAr: input.nameAr, type: parent.type, money: !!parent.moneyKind });
          return row;
        }),
      { finance_accounts_code_uq: 'CODE_TAKEN', finance_lines_account_fk: 'USED_PARENT', finance_invoice_lines_account_fk: 'USED_PARENT', finance_payments_account_fk: 'USED_PARENT', finance_payment_lines_account_fk: 'USED_PARENT' },
    );
  }

  async update(a: CompanyActor, id: string, b: { nameEn?: string; nameAr?: string; code?: string; active?: boolean }) {
    await asRefusal(
      () =>
        this.db.transaction(async (tx) => {
          await this.books.lock(tx, a.companyId);
          const was = await this.one(tx, a.companyId, id);
          if (!was.parentId) refuse('ROOT');
          if (b.code !== undefined && b.code !== was.code) {
            const parent = await this.one(tx, a.companyId, was.parentId);
            checkCode(b.code, parent.code);
            // The children's codes start with this one.
            if (await this.hasChildren(tx, id)) refuse('HAS_CHILDREN');
          }
          if (b.active === false && was.active) await this.assertCanClose(tx, was);
          if (b.active === true && !was.active && !(await this.one(tx, a.companyId, was.parentId)).active) refuse('CLOSED_ACCOUNT');
          await tx.update(financeAccounts).set({ nameEn: b.nameEn, nameAr: b.nameAr, code: b.code, active: b.active }).where(eq(financeAccounts.id, id));
          const now = { ...was, ...Object.fromEntries(Object.entries(b).filter(([, v]) => v !== undefined)) } as Account;
          const label = { code: now.code, nameEn: now.nameEn, nameAr: now.nameAr };
          if (now.active !== was.active) await this.books.log(tx, a, now.active ? 'ACCOUNT_REOPENED' : 'ACCOUNT_CLOSED', label);
          if (now.code !== was.code || now.nameEn !== was.nameEn || now.nameAr !== was.nameAr)
            await this.books.log(tx, a, 'ACCOUNT_CHANGED', { ...label, wasCode: was.code, wasNameEn: was.nameEn, wasNameAr: was.nameAr });
        }),
      { finance_accounts_code_uq: 'CODE_TAKEN' },
    );
    return { ok: true };
  }

  /** A closed account takes no more entries. What it owes or holds must be moved out first. */
  private async assertCanClose(tx: DbOrTx, acc: Account) {
    if (acc.purpose) refuse('SYSTEM_ACCOUNT');
    const [child] = await tx
      .select({ id: financeAccounts.id })
      .from(financeAccounts)
      .where(and(eq(financeAccounts.parentId, acc.id), eq(financeAccounts.active, true)))
      .limit(1);
    if (child) refuse('HAS_CHILDREN');
    if (acc.type === 'REVENUE' || acc.type === 'EXPENSE') return;
    const [t] = await tx
      .select({ sum: sql<string | null>`sum(${financeMonthTotals.debit} - ${financeMonthTotals.credit})` })
      .from(financeMonthTotals)
      .where(eq(financeMonthTotals.accountId, acc.id));
    if (Number(t?.sum ?? 0) !== 0) refuse('HAS_BALANCE');
  }

  private async hasChildren(tx: DbOrTx, id: string) {
    const [c] = await tx.select({ id: financeAccounts.id }).from(financeAccounts).where(eq(financeAccounts.parentId, id)).limit(1);
    return !!c;
  }

  async remove(a: CompanyActor, id: string) {
    await asRefusal(
      () =>
        this.db.transaction(async (tx) => {
          await this.books.lock(tx, a.companyId);
          const acc = await this.one(tx, a.companyId, id);
          if (!acc.parentId) refuse('ROOT');
          if (acc.purpose) refuse('SYSTEM_ACCOUNT');
          await tx.delete(financeAccounts).where(eq(financeAccounts.id, id));
          await this.books.log(tx, a, 'ACCOUNT_DELETED', { code: acc.code, nameEn: acc.nameEn, nameAr: acc.nameAr });
        }),
      { finance_accounts_parent_fk: 'HAS_CHILDREN', finance_lines_account_fk: 'IN_USE', finance_invoice_lines_account_fk: 'IN_USE', finance_payments_account_fk: 'IN_USE', finance_payment_lines_account_fk: 'IN_USE', finance_regulars_account_fk: 'IN_USE', finance_regular_lines_account_fk: 'IN_USE' },
    );
    return { ok: true };
  }

  // ---------- reports ----------

  /** One account's posted entries over whole months, with the running balance. */
  async statement(a: CompanyActor, id: string, q: { from: string; to: string; page?: number }): Promise<AccountStatement> {
    const acc = await this.one(this.db, a.companyId, id);
    const first = `${q.from}-01`;
    const [t] = await this.db
      .select({
        opening: sql<string>`coalesce(sum(${financeMonthTotals.debit} - ${financeMonthTotals.credit}) filter (where ${financeMonthTotals.month} < ${first}), 0)`,
        debit: sql<string>`coalesce(sum(${financeMonthTotals.debit}) filter (where ${financeMonthTotals.month} >= ${first}), 0)`,
        credit: sql<string>`coalesce(sum(${financeMonthTotals.credit}) filter (where ${financeMonthTotals.month} >= ${first}), 0)`,
      })
      .from(financeMonthTotals)
      .where(and(eq(financeMonthTotals.accountId, id), lte(financeMonthTotals.month, `${q.to}-01`)));
    const opening = Number(t.opening);
    const page = q.page ?? 1;
    const rows = await this.db
      .select({
        entryId: financeEntries.id,
        number: sql<number>`${financeEntries.number}`,
        date: financeEntries.entryDate,
        memo: sql<string>`coalesce(${financeLines.memo}, ${financeEntries.memo})`,
        amount: financeLines.amount,
        running: sql<string>`sum(${financeLines.amount}) over (order by ${financeEntries.entryDate}, ${financeEntries.number}, ${financeLines.position})`,
        count: sql<number>`(count(*) over ())::int`,
      })
      .from(financeLines)
      .innerJoin(financeEntries, eq(financeEntries.id, financeLines.entryId))
      .where(
        and(
          eq(financeLines.accountId, id),
          eq(financeEntries.status, 'POSTED'),
          gte(financeEntries.entryDate, first),
          lte(financeEntries.entryDate, monthEnd(q.to)),
        ),
      )
      .orderBy(asc(financeEntries.entryDate), asc(financeEntries.number), asc(financeLines.position))
      .limit(STATEMENT_PAGE)
      .offset((page - 1) * STATEMENT_PAGE);
    const debit = Number(t.debit);
    const credit = Number(t.credit);
    return {
      account: { id: acc.id, code: acc.code, nameEn: acc.nameEn, nameAr: acc.nameAr, type: acc.type },
      opening,
      debit,
      credit,
      closing: opening + debit - credit,
      rows: rows.map(({ running, count: _, ...r }) => ({ ...r, balance: opening + Number(running) })),
      page,
      pages: Math.max(1, Math.ceil((rows[0]?.count ?? 0) / STATEMENT_PAGE)),
    };
  }

  /** Every account with its opening, movement and closing over whole months. Groups add up what is under them. */
  async trialBalance(a: CompanyActor, q: { from: string; to: string }): Promise<TrialBalance> {
    await this.books.find(a.companyId);
    const first = `${q.from}-01`;
    const rows = await this.all(a.companyId);
    const before = await this.db
      .select({ id: financeMonthTotals.accountId, sum: sql<string>`sum(${financeMonthTotals.debit} - ${financeMonthTotals.credit})` })
      .from(financeMonthTotals)
      .where(and(eq(financeMonthTotals.companyId, a.companyId), lt(financeMonthTotals.month, first)))
      .groupBy(financeMonthTotals.accountId);
    const during = await this.db
      .select({ id: financeMonthTotals.accountId, debit: sql<string>`sum(${financeMonthTotals.debit})`, credit: sql<string>`sum(${financeMonthTotals.credit})` })
      .from(financeMonthTotals)
      .where(and(eq(financeMonthTotals.companyId, a.companyId), gte(financeMonthTotals.month, first), lte(financeMonthTotals.month, `${q.to}-01`)))
      .groupBy(financeMonthTotals.accountId);
    const [opening, debit, credit] = rollUp(rows, [
      new Map(before.map((r) => [r.id, Number(r.sum)])),
      new Map(during.map((r) => [r.id, Number(r.debit)])),
      new Map(during.map((r) => [r.id, Number(r.credit)])),
    ]);
    const depth = new Map<string, number>();
    const out: TrialBalanceRow[] = rows.map((r) => {
      const d = r.parentId ? (depth.get(r.parentId) ?? 0) + 1 : 0;
      depth.set(r.id, d);
      const [o, dr, cr] = [opening.get(r.id)!, debit.get(r.id)!, credit.get(r.id)!];
      return { accountId: r.id, parentId: r.parentId, code: r.code, nameEn: r.nameEn, nameAr: r.nameAr, isLeaf: r.isLeaf, depth: d, opening: o, debit: dr, credit: cr, closing: o + dr - cr };
    });
    const sum = (k: 'opening' | 'debit' | 'credit' | 'closing') => out.reduce((n, r) => (r.isLeaf ? n + r[k] : n), 0);
    return { from: q.from, to: q.to, rows: out, totals: { opening: sum('opening'), debit: sum('debit'), credit: sum('credit'), closing: sum('closing') } };
  }
}

/** Add each leaf's amount to every group above it. Rows come in code order, so a parent is always before its children. */
function rollUp(rows: Account[], columns: Array<Map<string, number>>): Array<Map<string, number>> {
  return columns.map((leaf) => {
    const sums = new Map(rows.map((r) => [r.id, leaf.get(r.id) ?? 0]));
    for (const r of [...rows].reverse()) if (r.parentId) sums.set(r.parentId, (sums.get(r.parentId) ?? 0) + sums.get(r.id)!);
    return sums;
  });
}

function checkCode(code: string, parent: string) {
  if (!code.startsWith(parent) || code.length <= parent.length) refuse('CODE_PARENT');
}

/** The next free code under a parent: 1101, 1102 → 1103. */
export function nextCode(parent: string, codes: string[]): string {
  const taken = new Set(codes);
  // Under a main group (one digit) codes grow by one digit, below that by two.
  const width = parent.length === 1 ? 1 : 2;
  for (let n = 1; n < 10 ** width; n++) {
    const c = parent + String(n).padStart(width, '0');
    if (!taken.has(c)) return c;
  }
  for (let n = 1; ; n++) {
    const c = parent + String(n).padStart(width + 1, '0');
    if (!taken.has(c)) return c;
  }
}

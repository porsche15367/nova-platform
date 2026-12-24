import { Inject, Injectable } from '@nestjs/common';
import { and, eq, gte, inArray, isNull, lte, sql } from 'drizzle-orm';
import { monthEnd, type BankCheck, type BankDetail, type BankLineItem, type BankMatchItem, type BankRow } from '@nova/shared';
import type { CompanyActor } from '../auth/decorators';
import { businessDay } from '../common/time';
import { DB } from '../common/tokens';
import type { Db, DbOrTx, Tx } from '../database/db';
import { financeAccounts, financeBankLines, financeMatchedLines, financeMatches, financeStatements } from '../database/schema';
import { BooksService } from './books.service';
import { refuse } from './finance.errors';

/** A bank can take this long to show what the books already have, or the other way round. */
const DAYS_APART = 10;
const SHOWN = 500;
type Row = Record<string, unknown>;

/**
 * Checks each bank account against its statement, month by month. The two agree when the statement's balance equals the
 * books' balance, less what the bank hasn't shown yet, plus what the books don't have yet. A cash box is counted instead.
 */
@Injectable()
export class BankService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly books: BooksService,
  ) {}

  /** Lines in the books for these accounts, up to a date. Opening balances, and what undoes them, are where matching starts. */
  private bookLines(company: string, end: string) {
    return sql`select l.id, l.account_id, l.amount, coalesce(l.memo, e.memo) as description, e.entry_date as date, e.id as entry_id, e.number, m.settled_on, m.id as match_id, l.position
      from finance_lines l join finance_entries e on e.id = l.entry_id join finance_accounts a on a.id = l.account_id
      left join finance_entries u on u.id = e.reverses_entry_id
      left join finance_matched_lines ml on ml.line_id = l.id left join finance_matches m on m.id = ml.match_id
      where l.company_id = ${company} and a.money_kind = 'CASH' and not a.cash_box and e.status = 'POSTED' and e.entry_date <= ${end}
        and e.source <> 'OPENING' and u.source is distinct from 'OPENING'`;
  }
  private bankLines(company: string, end: string) {
    return sql`select b.id, b.account_id, b.amount, b.description, b.date, m.settled_on, m.id as match_id, b.created_at
      from finance_bank_lines b left join finance_matches m on m.id = b.match_id where b.company_id = ${company} and b.date <= ${end}`;
  }

  /** Every cash and bank account that is open or still holds something. */
  async checks(a: CompanyActor, month: string, only?: string, db: DbOrTx = this.db): Promise<BankCheck[]> {
    const end = monthEnd(month);
    const { rows } = await db.execute(sql`
      with k as (${this.bookLines(a.companyId, end)}), b as (${this.bankLines(a.companyId, end)}),
      ko as (select account_id, count(*)::int as n, sum(amount) as t from k where settled_on is null or settled_on > ${end} group by 1),
      bo as (select account_id, count(*)::int as n, sum(amount) as t from b where settled_on is null or settled_on > ${end} group by 1),
      t as (select account_id, sum(debit - credit) as books from finance_month_totals where company_id = ${a.companyId} and month <= ${`${month}-01`} group by 1)
      select a.id, a.code, a.name_en, a.name_ar, a.cash_box, coalesce(t.books, 0) as books, s.closing, s.done_at, u.name as done_by,
             coalesce(ko.n, 0) as kn, coalesce(ko.t, 0) as kt, coalesce(bo.n, 0) as bn, coalesce(bo.t, 0) as bt
        from finance_accounts a left join t on t.account_id = a.id left join ko on ko.account_id = a.id left join bo on bo.account_id = a.id
        left join finance_statements s on s.account_id = a.id and s.month = ${`${month}-01`} left join users u on u.id = s.done_by
       where a.company_id = ${a.companyId} and a.money_kind = 'CASH' and a.is_leaf and (a.active or coalesce(t.books, 0) <> 0) ${only ? sql`and a.id = ${only}` : sql``}
       order by a.code`);
    return rows.map((r) => {
      const books = Number(r['books']);
      const closing = r['closing'] === null ? null : Number(r['closing']);
      const booksOnly = { count: r['kn'] as number, total: Number(r['kt']) };
      const bankOnly = { count: r['bn'] as number, total: Number(r['bt']) };
      return {
        account: { id: r['id'] as string, code: r['code'] as string, nameEn: r['name_en'] as string, nameAr: r['name_ar'] as string },
        cashBox: r['cash_box'] as boolean,
        books,
        closing,
        booksOnly,
        bankOnly,
        gap: closing === null ? null : closing - (books - booksOnly.total + bankOnly.total),
        done: r['done_at'] ? { byName: r['done_by'] as string, at: new Date(r['done_at'] as string).toISOString() } : null,
      };
    });
  }

  /** What is on one side only at the end of the month, oldest first. */
  async open(a: CompanyActor, accountId: string, month: string, limit = SHOWN): Promise<{ booksOnlyLines: BankLineItem[]; bankOnlyLines: BankLineItem[] }> {
    const end = monthEnd(month);
    const where = sql`where account_id = ${accountId} and (settled_on is null or settled_on > ${end})`;
    const [k, b] = await Promise.all([
      this.db.execute(sql`select * from (${this.bookLines(a.companyId, end)}) k ${where} order by date, number, position limit ${limit}`),
      this.db.execute(sql`select * from (${this.bankLines(a.companyId, end)}) b ${where} order by date, created_at, id limit ${limit}`),
    ]);
    return { booksOnlyLines: k.rows.map(toLine), bankOnlyLines: b.rows.map(toLine) };
  }

  async get(a: CompanyActor, accountId: string, month: string): Promise<BankDetail> {
    await this.books.find(a.companyId);
    const [check] = await this.checks(a, month, accountId);
    if (!check) refuse('PAYMENT_ACCOUNT');
    const end = monthEnd(month);
    const { rows: found } = await this.db.execute(
      sql`select id from finance_matches where account_id = ${accountId} and settled_on between ${`${month}-01`} and ${end} order by settled_on desc, created_at desc, id limit ${SHOWN}`,
    );
    const ids = found.map((r) => r['id'] as string);
    const matches = new Map<string, BankMatchItem>(ids.map((id) => [id, { id, bank: [], books: [] }]));
    if (ids.length) {
      const [k, b] = await Promise.all([
        this.db.execute(sql`select * from (${this.bookLines(a.companyId, end)}) k where account_id = ${accountId} and settled_on between ${`${month}-01`} and ${end} order by date, number`),
        this.db.execute(sql`select * from (${this.bankLines(a.companyId, end)}) b where account_id = ${accountId} and settled_on between ${`${month}-01`} and ${end} order by date, created_at`),
      ]);
      for (const r of k.rows) matches.get(r['match_id'] as string)?.books.push(toLine(r));
      for (const r of b.rows) matches.get(r['match_id'] as string)?.bank.push(toLine(r));
    }
    return { ...check, month, ...(await this.open(a, accountId, month)), matches: [...matches.values()] };
  }

  // ---------- changing ----------

  /** One change at a time per company, on a real cash or bank account. */
  private async change(a: CompanyActor, accountId: string, work: (tx: Tx, startDate: string, acc: typeof financeAccounts.$inferSelect) => Promise<unknown>) {
    return this.db.transaction(async (tx) => {
      const books = await this.books.lock(tx, a.companyId);
      const [acc] = await tx.select().from(financeAccounts).where(and(eq(financeAccounts.id, accountId), eq(financeAccounts.companyId, a.companyId)));
      if (!acc?.isLeaf || acc.moneyKind !== 'CASH') refuse('PAYMENT_ACCOUNT');
      return work(tx, books.startDate, acc);
    });
  }

  /** A finished month keeps its lines and matches until it is opened again. */
  private async assertOpen(tx: Tx, accountId: string, dates: string[]) {
    if (!dates.length) return;
    const months = [...new Set(dates.map((d) => `${d.slice(0, 7)}-01`))];
    const [done] = await tx
      .select({ month: financeStatements.month })
      .from(financeStatements)
      .where(and(eq(financeStatements.accountId, accountId), inArray(financeStatements.month, months), sql`${financeStatements.doneAt} is not null`))
      .limit(1);
    if (done) refuse('BANK_DONE');
  }

  async setClosing(a: CompanyActor, accountId: string, month: string, closing: number) {
    await this.change(a, accountId, async (tx, start) => {
      if (`${month}-01` < start) refuse('BEFORE_START');
      if (month > businessDay().slice(0, 7)) refuse('PAID_FUTURE');
      await this.assertOpen(tx, accountId, [`${month}-01`]);
      await tx
        .insert(financeStatements)
        .values({ companyId: a.companyId, accountId, month: `${month}-01`, closing })
        .onConflictDoUpdate({ target: [financeStatements.accountId, financeStatements.month], set: { closing } });
    });
    return this.get(a, accountId, month);
  }

  /** Counted by hand, or matched with a statement. */
  async setCashBox(a: CompanyActor, accountId: string, cashBox: boolean) {
    await this.change(a, accountId, (tx) => tx.update(financeAccounts).set({ cashBox }).where(eq(financeAccounts.id, accountId)));
    return { ok: true };
  }

  /** Add statement lines. Ones already here are skipped, so the same file can be sent twice, or a longer one later. */
  async addLines(a: CompanyActor, accountId: string, rows: BankRow[]): Promise<{ added: number; skipped: number; matched: number }> {
    return this.change(a, accountId, async (tx, start, acc) => {
      if (acc.cashBox) refuse('PAYMENT_ACCOUNT');
      const dates = rows.map((r) => r.date).sort();
      if (dates[0] < start) refuse('BEFORE_START');
      if (dates.at(-1)! > businessDay()) refuse('PAID_FUTURE');
      const key = (r: BankRow) => JSON.stringify([r.date, r.amount, r.description.trim().toLowerCase()]);
      const here = new Map<string, number>();
      for (const r of await tx
        .select({ date: financeBankLines.date, amount: financeBankLines.amount, description: financeBankLines.description })
        .from(financeBankLines)
        .where(and(eq(financeBankLines.accountId, accountId), gte(financeBankLines.date, dates[0]), lte(financeBankLines.date, dates.at(-1)!))))
        here.set(key(r), (here.get(key(r)) ?? 0) + 1);
      const fresh = rows.filter((r) => {
        const n = here.get(key(r)) ?? 0;
        if (n) here.set(key(r), n - 1);
        return !n;
      });
      await this.assertOpen(tx, accountId, fresh.map((r) => r.date));
      for (let i = 0; i < fresh.length; i += 500)
        await tx.insert(financeBankLines).values(fresh.slice(i, i + 500).map((r) => ({ companyId: a.companyId, accountId, date: r.date, amount: r.amount, description: r.description.trim(), createdBy: a.userId })));
      return { added: fresh.length, skipped: rows.length - fresh.length, matched: await this.autoMatch(tx, a, accountId) };
    }) as Promise<{ added: number; skipped: number; matched: number }>;
  }

  async removeLine(a: CompanyActor, id: string) {
    const [l] = await this.db.select().from(financeBankLines).where(and(eq(financeBankLines.id, id), eq(financeBankLines.companyId, a.companyId)));
    if (!l) refuse('BANK_CHANGED');
    await this.change(a, l.accountId, async (tx) => {
      await this.assertOpen(tx, l.accountId, [l.date]);
      const gone = await tx.delete(financeBankLines).where(and(eq(financeBankLines.id, id), isNull(financeBankLines.matchId))).returning({ id: financeBankLines.id });
      if (!gone.length) refuse('BANK_CHANGED');
    });
    return { ok: true };
  }

  private async save(tx: Tx, a: CompanyActor, accountId: string, settledOn: string, bankIds: string[], lineIds: string[]) {
    const [m] = await tx.insert(financeMatches).values({ companyId: a.companyId, accountId, settledOn, createdBy: a.userId }).returning({ id: financeMatches.id });
    if (bankIds.length) await tx.update(financeBankLines).set({ matchId: m.id }).where(inArray(financeBankLines.id, bankIds));
    if (lineIds.length) await tx.insert(financeMatchedLines).values(lineIds.map((lineId) => ({ lineId, matchId: m.id })));
  }

  /** Lines in the books that nothing matches yet, among these. */
  private async freeBooks(tx: Tx, a: CompanyActor, accountId: string, ids: string[]) {
    if (!ids.length) return [];
    const { rows } = await tx.execute(sql`select * from (${this.bookLines(a.companyId, businessDay())}) k where account_id = ${accountId} and match_id is null and id in ${ids}`);
    if (rows.length !== ids.length) refuse('BANK_CHANGED');
    return rows.map(toLine);
  }

  /** Match by hand: any number on each side, adding up to the same. Lines in the books that cancel out can go together too. */
  async match(a: CompanyActor, accountId: string, b: { bankIds: string[]; lineIds: string[] }) {
    const [bankIds, lineIds] = [[...new Set(b.bankIds)], [...new Set(b.lineIds)]];
    await this.change(a, accountId, async (tx) => {
      const bank = bankIds.length
        ? await tx.select().from(financeBankLines).where(and(eq(financeBankLines.accountId, accountId), isNull(financeBankLines.matchId), inArray(financeBankLines.id, bankIds)))
        : [];
      if (bank.length !== bankIds.length) refuse('BANK_CHANGED');
      const books = await this.freeBooks(tx, a, accountId, lineIds);
      const sum = (xs: Array<{ amount: number }>) => xs.reduce((n, x) => n + x.amount, 0);
      if (!(bank.length + books.length) || sum(bank) !== sum(books)) refuse('BANK_SUM');
      const dates = [...bank, ...books].map((x) => x.date).sort();
      await this.assertOpen(tx, accountId, [dates.at(-1)!]);
      await this.save(tx, a, accountId, dates.at(-1)!, bankIds, lineIds);
    });
    return { ok: true };
  }

  /** For a statement on paper: these are on it, as the books have them. */
  async seen(a: CompanyActor, accountId: string, lineIds: string[]) {
    await this.change(a, accountId, async (tx) => {
      const lines = await this.freeBooks(tx, a, accountId, [...new Set(lineIds)]);
      await this.assertOpen(tx, accountId, lines.map((l) => l.date));
      for (const l of lines) {
        const [b] = await tx
          .insert(financeBankLines)
          .values({ companyId: a.companyId, accountId, date: l.date, amount: l.amount, description: l.description, createdBy: a.userId })
          .returning({ id: financeBankLines.id });
        await this.save(tx, a, accountId, l.date, [b.id], [l.id]);
      }
    });
    return { ok: true };
  }

  async unmatch(a: CompanyActor, matchId: string) {
    const [m] = await this.db.select().from(financeMatches).where(and(eq(financeMatches.id, matchId), eq(financeMatches.companyId, a.companyId)));
    if (!m) refuse('BANK_CHANGED');
    await this.change(a, m.accountId, async (tx) => {
      await this.assertOpen(tx, m.accountId, [m.settledOn]);
      await tx.delete(financeMatches).where(eq(financeMatches.id, matchId));
    });
    return { ok: true };
  }

  /**
   * Pair what is clearly the same: the exact amount, a few days apart at most. When several fit, one whose reference or cheque
   * number is in the bank's text goes first, then the nearest date. An entry and its reversal cancel out by themselves.
   */
  private async autoMatch(tx: Tx, a: CompanyActor, accountId: string): Promise<number> {
    const undone = await tx.execute(sql`with k as (${this.bookLines(a.companyId, businessDay())} and l.account_id = ${accountId} and m.id is null)
      select o.id as old_id, r.id as new_id, r.date::text as date from k r join finance_entries e on e.id = r.entry_id
        join k o on o.entry_id = e.reverses_entry_id and o.position = r.position and o.amount = -r.amount
        where not exists (select 1 from finance_statements s where s.account_id = ${accountId} and s.done_at is not null and s.month = date_trunc('month', r.date))`);
    for (const r of undone.rows) await this.save(tx, a, accountId, r['date'] as string, [], [r['old_id'] as string, r['new_id'] as string]);

    const pairs = await tx.execute(sql`with k as (${this.bookLines(a.companyId, businessDay())} and l.account_id = ${accountId} and m.id is null)
      select b.id as bank_id, k.id as line_id, greatest(b.date, k.date)::text as date
        from finance_bank_lines b join k on k.amount = b.amount and abs(k.date - b.date) <= ${DAYS_APART}
        join finance_entries e on e.id = k.entry_id left join finance_payments p on p.id = e.payment_id left join finance_cheques c on c.id = e.cheque_id
       where b.account_id = ${accountId} and b.match_id is null
         and not exists (select 1 from finance_statements s where s.account_id = ${accountId} and s.done_at is not null and s.month = date_trunc('month', greatest(b.date, k.date)))
       order by coalesce(length(p.reference) > 2 and position(lower(p.reference) in lower(b.description)) > 0, false)
             or coalesce(length(c.number) > 2 and position(lower(c.number) in lower(b.description)) > 0, false) desc,
             abs(k.date - b.date), b.date, b.id, k.number limit 20000`);
    const used = new Set<string>();
    let n = 0;
    for (const p of pairs.rows) {
      const [bankId, lineId] = [p['bank_id'] as string, p['line_id'] as string];
      if (used.has(bankId) || used.has(lineId)) continue;
      used.add(bankId).add(lineId);
      await this.save(tx, a, accountId, p['date'] as string, [bankId], [lineId]);
      n++;
    }
    return n;
  }

  /** Run the matching again, after something was added to the books. */
  async rematch(a: CompanyActor, accountId: string): Promise<{ matched: number }> {
    return { matched: (await this.change(a, accountId, (tx) => this.autoMatch(tx, a, accountId))) as number };
  }

  /** The month is checked. A bank's lines must explain its balance; what is still on one side only stays listed for the CEO. */
  async finish(a: CompanyActor, accountId: string, month: string) {
    await this.change(a, accountId, async (tx) => {
      if (monthEnd(month) >= businessDay()) refuse('MONTH_OPEN');
      await this.assertOpen(tx, accountId, [`${month}-01`]);
      const [c] = await this.checks(a, month, accountId, tx);
      if (!c || c.closing === null) refuse('BANK_CLOSING');
      if (c.gap && !c.cashBox) refuse('BANK_GAP');
      await tx.update(financeStatements).set({ doneBy: a.userId, doneAt: new Date() }).where(and(eq(financeStatements.accountId, accountId), eq(financeStatements.month, `${month}-01`)));
      await this.books.log(tx, a, 'BANK_CHECKED', { month, code: c.account.code, nameEn: c.account.nameEn, nameAr: c.account.nameAr });
    });
    return this.get(a, accountId, month);
  }

  async reopen(a: CompanyActor, accountId: string, month: string) {
    await this.change(a, accountId, async (tx, _start, acc) => {
      const back = await tx
        .update(financeStatements)
        .set({ doneBy: null, doneAt: null })
        .where(and(eq(financeStatements.accountId, accountId), eq(financeStatements.month, `${month}-01`), sql`${financeStatements.doneAt} is not null`))
        .returning({ month: financeStatements.month });
      if (back.length) await this.books.log(tx, a, 'BANK_REOPENED', { month, code: acc.code, nameEn: acc.nameEn, nameAr: acc.nameAr });
    });
    return this.get(a, accountId, month);
  }
}

function toLine(r: Row): BankLineItem {
  const day = (v: unknown) => (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10);
  return {
    id: r['id'] as string,
    date: day(r['date']),
    description: r['description'] as string,
    amount: Number(r['amount']),
    entry: r['entry_id'] ? { id: r['entry_id'] as string, number: r['number'] as number } : null,
    settledOn: r['settled_on'] ? day(r['settled_on']) : null,
  };
}

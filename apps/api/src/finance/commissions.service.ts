import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, eq, isNull, sql, type SQL } from 'drizzle-orm';
import {
  splitCommission,
  type CommissionInput,
  type CommissionPart,
  type CommissionReceipt,
  type CommissionRow,
  type CommissionSummary,
  type CommissionView,
  type DealCommission,
  type DeveloperOwed,
  type Page,
  type PartShare,
  type ReceiptInput,
  type TermPart,
  type TermsInput,
  type TermsItem,
} from '@nova/shared';
import type { CompanyActor } from '../auth/decorators';
import { PAGE_DEFAULT } from '../common/page';
import { businessDay } from '../common/time';
import { DB } from '../common/tokens';
import type { Db, DbOrTx, Tx } from '../database/db';
import { commissionParts, commissionReceiptParts, commissionReceipts, commissionTerms, developers, financeAccounts, projects } from '../database/schema';
import { BooksService } from './books.service';
import { CHEQUE_CLASHES, ChequesService } from './cheques.service';
import { EntriesService } from './entries.service';
import { owedShares } from './team-payouts.service';
import { rememberTeams, TeamSharesService } from './team-shares.service';
import { TaxesService } from './taxes.service';
import { asRefusal, refuse } from './finance.errors';

/** The agreement for a deal: its project's own, or else its developer's. Deals outside Inventory are matched by name. */
const termsFor = sql`
  select t.rate, t.parts from commission_terms t
    join developers dv on dv.id = t.developer_id left join projects pj on pj.id = t.project_id
    left join properties u on u.id = d.property_id left join projects up on up.id = u.project_id
   where t.company_id = d.company_id
     and case when u.id is not null then t.developer_id = up.developer_id and (t.project_id is null or t.project_id = up.id)
              else lower(dv.name) = lower(trim(d.developer)) and (t.project_id is null or lower(pj.name) = lower(trim(d.project))) end
   order by t.project_id is null limit 1`;

/** Gives done deals the commission their developer agreed to. A deal keeps what it was given when the terms change later. */
@Injectable()
export class CommissionFiller {
  constructor(@Inject(DB) private readonly db: Db) {}

  async sweep(companyId?: string) {
    await rememberTeams(this.db, companyId);
    const { rows } = await this.db.execute(sql`
      select d.id, d.company_id, d.value * 100 as price, t.rate, t.parts from deals d cross join lateral (${termsFor}) t
       where d.kind = 'DONE_DEAL' and d.finance_status <> 'CANCELLED' and ${companyId ? sql`d.company_id = ${companyId}` : sql`true`}
         and not exists (select 1 from commission_parts c where c.deal_id = d.id and not c.dropped) limit 1000`);
    for (const r of rows) {
      const parts = splitCommission(Number(r.price), r.rate as number, r.parts as TermPart[]).filter((p) => p.amount > 0);
      // Another worker or the accountant may have been first.
      if (parts.length) await this.db.insert(commissionParts).values(parts.map((p, position) => ({ companyId: r.company_id as string, dealId: r.id as string, position, ...p }))).onConflictDoNothing();
    }
  }
}

/** Every part with what the client paid and what the developer paid. A receipt counts until its entry is undone or its cheque bounces. */
export const PARTS = sql`
  select c.*, c.amount + c.vat as total, d.finance_status = 'CANCELLED' as cancelled, d.value * 100 as price, d.unit, d.project, nullif(trim(d.developer), '') as developer, cl.name as client_name,
    pay.paid * 10000 >= d.value * 100 * c.client_percent as reached,
    (select max(x.paid_on)::text from (select paid_on, sum(amount) over (order by paid_on, created_at) - amount as before from client_payments where deal_id = d.id and removed_at is null) x
      where x.before * 10000 < d.value * 100 * c.client_percent) as reached_on,
    commission_received(c.id) as received,
    (select e.id from finance_entries e where c.earned_on is not null and e.commission_part_id = c.id order by e.number desc limit 1) as entry_id,
    case when c.earned_on is not null and not c.opening and c.vat = 0 then round(c.amount::numeric * coalesce(tax_rate(c.company_id, 'VAT', c.earned_on), 0) / 10000)::bigint else 0 end as vat_missing,
    (select e.id from finance_entries e where c.vat > 0 and e.vat_part_id = c.id order by e.number desc limit 1) as vat_entry_id,
    r.remind_at, r.remind_reason,
    (select jsonb_build_object('entryId', s.entry_id, 'total', sum(s.amount), 'people', jsonb_agg(jsonb_build_object('userId', s.user_id, 'name', u.name, 'percent', s.percent, 'amount', s.amount) order by s.role))
       from commission_shares s join users u on u.id = s.user_id where s.entry_id = commission_share_live(c.id) group by s.entry_id) as share
  from commission_parts c join deals d on d.id = c.deal_id join clients cl on cl.id = d.client_id
  left join commission_reminders r on r.part_id = c.id and r.remind_due = c.due_date
  cross join lateral (select coalesce(sum(amount), 0)::bigint as paid from client_payments where deal_id = d.id and removed_at is null) pay`;
const MISSING = sql`d.kind = 'DONE_DEAL' and d.finance_status <> 'CANCELLED' and not exists (select 1 from commission_parts c where c.deal_id = d.id and not c.dropped)`;
export const VIEWS: Record<Exclude<CommissionView, 'MISSING'>, SQL> = {
  READY: sql`p.earned_on is null and p.reached and not p.cancelled`,
  OWED: sql`p.earned_on is not null and p.received < p.total`,
  SHARES: sql`p.earned_on is not null and not p.opening and p.share is null`,
  VAT: sql`p.vat_missing > 0`,
  WAITING: sql`p.earned_on is null and not p.reached and not p.cancelled`,
};
const DAY = 86_400_000;

export function toPart(r: Record<string, unknown>): CommissionPart {
  const [amount, received] = [Number(r.amount), Number(r.received)];
  const earned = r.earned_on as string | null;
  const due = r.due_date as string | null;
  const vat = Number(r.vat);
  const left = earned ? amount + vat - received : amount;
  return {
    id: r.id as string,
    position: r.position as number,
    clientPercent: r.client_percent as number,
    amount,
    vat,
    vatMissing: Number(r.vat_missing),
    vatEntryId: r.vat_entry_id as string | null,
    days: r.days as number,
    state: earned ? (left ? 'EARNED' : 'RECEIVED') : r.cancelled ? 'CLOSED' : r.reached ? 'READY' : 'WAITING',
    earnedOn: earned ?? (r.reached ? (r.reached_on as string | null) : null),
    dueDate: due,
    daysLate: earned && left && due ? Math.max(0, Math.round((Date.parse(businessDay()) - Date.parse(due)) / DAY)) : 0,
    received,
    left,
    opening: r.opening as boolean,
    entryId: r.entry_id as string | null,
    remind: earned && left && r.remind_at ? { at: new Date(r.remind_at as string).toISOString(), reason: r.remind_reason as string } : null,
    share: r.share as PartShare | null,
  };
}
/** Dates as text, over the raw ones. */
export const COLUMNS = (t: SQL) => sql`${t}.*, ${t}.earned_on::text as earned_on, ${t}.due_date::text as due_date, ${t}.remind_at::text as remind_at`;

/** Nova's commission: what each deal should bring, when it is earned, and what the developers still owe. */
@Injectable()
export class CommissionsService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly books: BooksService,
    private readonly entries: EntriesService,
    private readonly cheques: ChequesService,
    private readonly filler: CommissionFiller,
    private readonly shares: TeamSharesService,
    private readonly taxes: TaxesService,
  ) {}

  async summary(a: CompanyActor): Promise<CommissionSummary> {
    const r = await this.db.execute(sql`with p as (${PARTS} where not c.dropped and c.company_id = ${a.companyId})
      select coalesce(sum(p.total - p.received) filter (where ${VIEWS.OWED}), 0) as owed,
             coalesce(sum(p.total - p.received) filter (where ${VIEWS.OWED} and p.due_date < ${businessDay()}), 0) as late,
             count(*) filter (where ${VIEWS.READY}) as ready,
             count(*) filter (where ${VIEWS.SHARES}) as shares,
             count(*) filter (where ${VIEWS.VAT}) as vat,
             (select count(distinct t.user_id) from (${owedShares(sql`s.company_id = ${a.companyId}`)}) t where t.payable > 0) as pay_team,
             (select count(*) from deals d where d.company_id = ${a.companyId} and ${MISSING}) as missing,
             (select coalesce(sum(t.debit - t.credit), 0) from finance_month_totals t join finance_accounts x on x.id = t.account_id where t.company_id = ${a.companyId} and x.purpose = 'DEVELOPERS') as books from p`);
    const x = r.rows[0];
    return { owed: Number(x.owed), late: Number(x.late), ready: Number(x.ready), missing: Number(x.missing), shares: Number(x.shares), vat: Number(x.vat), payTeam: Number(x.pay_team), books: Number(x.books) };
  }

  /** Who owes what, the largest first. Names that differ only in capitals are one developer. */
  async developers(a: CompanyActor): Promise<DeveloperOwed[]> {
    const r = await this.db.execute(sql`with p as (${PARTS} where not c.dropped and c.company_id = ${a.companyId})
      select min(p.developer) as developer, count(*) as parts, sum(p.total - p.received) as owed,
             coalesce(sum(p.total - p.received) filter (where p.due_date < ${businessDay()}), 0) as late, min(p.due_date)::text as oldest
        from p where ${VIEWS.OWED} group by lower(p.developer) order by owed desc limit 500`);
    return r.rows.map((x) => ({ developer: x.developer as string | null, parts: Number(x.parts), owed: Number(x.owed), late: Number(x.late), oldestDue: x.oldest as string }));
  }

  /** Soonest due first. Pages go by position, because parts move as they are recorded. */
  async list(a: CompanyActor, f: { view: CommissionView; developer?: string; q?: string; limit?: number; cursor?: string }): Promise<Page<CommissionRow>> {
    const limit = f.limit ?? PAGE_DEFAULT;
    const from = Math.min(10_000, Math.max(0, Number(f.cursor) || 0));
    const like = f.q?.trim() ? `%${f.q.trim().replace(/[%_\\]/g, '')}%` : null;
    const search = (t: SQL, name: SQL) => (like ? sql`and (${name} ilike ${like} or ${t}.unit ilike ${like} or ${t}.project ilike ${like} or ${t}.developer ilike ${like})` : sql``);
    const { rows } =
      f.view === 'MISSING'
        ? await this.db.execute(sql`
            select d.id as deal_id, d.unit, d.project, d.developer, cl.name as client_name from deals d join clients cl on cl.id = d.client_id
             where d.company_id = ${a.companyId} and ${MISSING} ${search(sql`d`, sql`cl.name`)} order by d.created_at desc, d.id limit ${limit + 1} offset ${from}`)
        : await this.db.execute(sql`with p as (${PARTS} where not c.dropped and c.company_id = ${a.companyId})
            select ${COLUMNS(sql`p`)} from p where ${VIEWS[f.view]} ${f.developer === undefined ? sql`` : sql`and coalesce(lower(p.developer), '') = ${f.developer.trim().toLowerCase()}`} ${search(sql`p`, sql`p.client_name`)}
             order by p.due_date nulls last, p.reached_on nulls last, p.deal_id, p.position limit ${limit + 1} offset ${from}`);
    return {
      items: rows.slice(0, limit).map((r) => ({
        dealId: r.deal_id as string,
        clientName: r.client_name as string,
        unit: r.unit as string,
        project: r.project as string | null,
        developer: r.developer as string | null,
        part: f.view === 'MISSING' ? null : toPart(r),
      })),
      nextCursor: rows.length > limit ? String(from + limit) : null,
    };
  }

  async deal(a: CompanyActor, id: string): Promise<DealCommission> {
    const { rows } = await this.db.execute(sql`
      select d.id, d.unit, d.project, d.developer, d.value * 100 as price, d.finance_status = 'CANCELLED' as cancelled, cl.name as client_name, t.rate, t.parts,
             (select coalesce(sum(amount), 0) from client_payments where deal_id = d.id and removed_at is null) as paid
        from deals d join clients cl on cl.id = d.client_id left join lateral (${termsFor}) t on true
       where d.id = ${id} and d.company_id = ${a.companyId} and d.kind = 'DONE_DEAL'`);
    const d = rows[0];
    if (!d) throw new NotFoundException('Deal not found');
    const parts = (await this.db.execute(sql`with p as (${PARTS} where not c.dropped and c.deal_id = ${id}) select ${COLUMNS(sql`p`)} from p order by p.position`)).rows.map(toPart);
    const receipts = await this.db.execute(sql`
      select r.id, coalesce(e.entry_date, q.date)::text as date, sum(rp.amount) as amount, not commission_receipt_live(r.id) as undone, e.id as entry_id, e.number, q.id as cheque_id, q.number as cheque_number, q.status as cheque_status,
             (select jsonb_build_object('nameEn', x.name_en, 'nameAr', x.name_ar) from finance_lines l join finance_accounts x on x.id = l.account_id where l.entry_id = e.id and l.amount > 0 order by l.position limit 1) as account
        from commission_receipts r join commission_receipt_parts rp on rp.receipt_id = r.id join commission_parts c on c.id = rp.part_id
        left join finance_entries e on e.id = r.entry_id
        left join lateral (select c.*, (select min(t.entry_date) from finance_entries t where t.cheque_id = c.id and t.cheque_step = 'TAKE') as date from finance_cheques c where c.id = r.cheque_id) q on true
       where c.deal_id = ${id} group by r.id, e.id, q.id, q.number, q.status, q.date order by r.created_at desc`);
    return {
      dealId: id,
      clientName: d.client_name as string,
      unit: d.unit as string,
      project: d.project as string | null,
      developer: d.developer as string | null,
      price: Number(d.price),
      clientPaid: Number(d.paid),
      cancelled: d.cancelled as boolean,
      amount: parts.length ? parts.reduce((n, p) => n + p.amount, 0) : null,
      parts,
      receipts: receipts.rows.map(
        (r): CommissionReceipt => ({
          id: r.id as string,
          date: r.date as string,
          amount: Number(r.amount),
          account: r.account as CommissionReceipt['account'],
          cheque: r.cheque_id ? { id: r.cheque_id as string, number: r.cheque_number as string, waiting: r.cheque_status === 'WAITING' } : null,
          entry: r.entry_id ? { id: r.entry_id as string, number: r.number as number } : null,
          undone: r.undone as boolean,
        }),
      ),
      team: await this.shares.team(id),
      terms: d.rate ? { rate: d.rate as number, parts: d.parts as TermPart[] } : null,
    };
  }

  // ---------- what the accountant records ----------

  /** The deal is locked first, as recording a client's payment does, so what they paid can't change underneath. */
  private async lockDeal(tx: Tx, a: CompanyActor, id: string) {
    const { rows } = await tx.execute(sql`select id, unit, developer, finance_status from deals where id = ${id} and company_id = ${a.companyId} and kind = 'DONE_DEAL' for update`);
    if (!rows[0]) throw new NotFoundException('Deal not found');
    return rows[0] as { id: string; unit: string; developer: string | null; finance_status: string };
  }

  /** Sets the parts not in the books yet. Earned parts stay in front, as they were. */
  async set(a: CompanyActor, dealId: string, b: CommissionInput): Promise<DealCommission> {
    await asRefusal(() =>
      this.db.transaction(async (tx) => {
        const d = await this.lockDeal(tx, a, dealId);
        if (d.finance_status === 'CANCELLED') refuse('COMMISSION_STATE');
        const all = await tx.select().from(commissionParts).where(and(eq(commissionParts.dealId, dealId), eq(commissionParts.dropped, false)));
        const kept = all.filter((p) => p.earnedOn);
        if (!kept.length && !b.parts.length) refuse('COMMISSION_PARTS');
        if (b.parts.some((p, n) => n > 0 && p.clientPercent < b.parts[n - 1].clientPercent)) refuse('COMMISSION_PARTS');
        await tx.update(commissionParts).set({ dropped: true }).where(and(eq(commissionParts.dealId, dealId), isNull(commissionParts.earnedOn)));
        const start = Math.max(-1, ...kept.map((p) => p.position)) + 1;
        if (b.parts.length) await tx.insert(commissionParts).values(b.parts.map((p, n) => ({ companyId: a.companyId, dealId, position: start + n, ...p })));
        const amount = [...kept, ...b.parts].reduce((n, p) => n + p.amount, 0);
        await this.books.log(tx, a, 'COMMISSION_SET', { dealId, unit: d.unit, amount, was: all.reduce((n, p) => n + p.amount, 0) });
      }),
    );
    return this.deal(a, dealId);
  }

  /** The client has paid enough: the developer owes this part now, so it goes in the books. */
  async earn(a: CompanyActor, partId: string, b: { date: string } | { opening: true; date: string; left: number }): Promise<DealCommission> {
    if (b.date > businessDay()) refuse('PAID_FUTURE');
    const [found] = await this.db.select({ dealId: commissionParts.dealId }).from(commissionParts).where(and(eq(commissionParts.id, partId), eq(commissionParts.companyId, a.companyId)));
    if (!found) throw new NotFoundException('Commission not found');
    await asRefusal(() =>
      this.db.transaction(async (tx) => {
        const books = await this.books.lock(tx, a.companyId);
        const d = await this.lockDeal(tx, a, found.dealId);
        const { rows } = await tx.execute(sql`with p as (${PARTS} where not c.dropped and c.id = ${partId}) select ${COLUMNS(sql`p`)} from p`);
        const p = rows[0] && toPart(rows[0]);
        if (!p || (p.state !== 'READY' && p.state !== 'WAITING')) refuse('COMMISSION_STATE');
        if ('opening' in b) {
          // Earned before the books started, so the opening balances already count it.
          if (b.date >= books.startDate) refuse('OPENING_DATE');
          if (b.left > p.amount) refuse('COMMISSION_OVER');
          await tx.update(commissionParts).set({ opening: true, earnedOn: b.date, dueDate: sql`${b.date}::date + ${commissionParts.days}`, paidBefore: p.amount - b.left }).where(eq(commissionParts.id, partId));
          return;
        }
        if (p.state !== 'READY') refuse('COMMISSION_NOT_REACHED');
        await this.entries.bookCommission(tx, a, {
          partId,
          date: b.date,
          memo: `${d.developer?.trim() || d.unit}: ${d.unit}`,
          lines: [
            { accountId: await this.books.accountFor(tx, a.companyId, 'DEVELOPERS'), amount: p.amount },
            { accountId: await this.books.accountFor(tx, a.companyId, 'COMMISSION'), amount: -p.amount },
          ],
        });
        // With the commission for now. If VAT turns out to be due on another day, only this call moves.
        await this.taxes.bookVat(tx, a, { partId, amount: p.amount, rateOn: b.date, date: b.date, memo: d.unit });
        await this.shares.book(tx, a, { partId, dealId: d.id, amount: p.amount, date: b.date, memo: d.unit }, true);
      }),
    );
    return this.deal(a, found.dealId);
  }

  /** Records the VAT of a part that was earned before the rate was entered. */
  async vat(a: CompanyActor, partId: string, date: string): Promise<DealCommission> {
    if (date > businessDay()) refuse('PAID_FUTURE');
    const [p] = await this.db.select().from(commissionParts).where(and(eq(commissionParts.id, partId), eq(commissionParts.companyId, a.companyId)));
    if (!p) throw new NotFoundException('Commission not found');
    if (!p.earnedOn) refuse('VAT_STATE');
    await asRefusal(() =>
      this.db.transaction(async (tx) => {
        await this.books.lock(tx, a.companyId);
        const d = await this.lockDeal(tx, a, p.dealId);
        if (!(await this.taxes.bookVat(tx, a, { partId, amount: p.amount, rateOn: p.earnedOn!, date, memo: d.unit }))) refuse('VAT_STATE');
      }),
    );
    return this.deal(a, p.dealId);
  }

  /** Books the team's share of an earned part, when it couldn't be booked with it. */
  async share(a: CompanyActor, partId: string, date: string): Promise<DealCommission> {
    if (date > businessDay()) refuse('PAID_FUTURE');
    const [p] = await this.db.select().from(commissionParts).where(and(eq(commissionParts.id, partId), eq(commissionParts.companyId, a.companyId)));
    if (!p) throw new NotFoundException('Commission not found');
    await asRefusal(() =>
      this.db.transaction(async (tx) => {
        await this.books.lock(tx, a.companyId);
        const d = await this.lockDeal(tx, a, p.dealId);
        await this.shares.book(tx, a, { partId, dealId: d.id, amount: p.amount, date, memo: d.unit });
      }),
    );
    return this.deal(a, p.dealId);
  }

  /** Takes back "from before the books", while nothing has been received for it. */
  async unearn(a: CompanyActor, partId: string): Promise<DealCommission> {
    const mine = and(eq(commissionParts.id, partId), eq(commissionParts.companyId, a.companyId));
    const [p] = await this.db.select().from(commissionParts).where(mine);
    if (!p) throw new NotFoundException('Commission not found');
    if (!p.opening) refuse('COMMISSION_STATE');
    await asRefusal(() =>
      this.db.transaction(async (tx) => {
        await this.books.lock(tx, a.companyId);
        const { rows } = await tx.execute(sql`select commission_received(${partId}) as received`);
        if (Number(rows[0].received) > p.paidBefore) refuse('COMMISSION_PAID');
        await tx.update(commissionParts).set({ opening: false, earnedOn: null, dueDate: null, paidBefore: 0 }).where(mine);
      }),
    );
    return this.deal(a, p.dealId);
  }

  /** The developer paid: a transfer, cash or a cheque, and any tax they held back, against the parts it covers. */
  async receive(a: CompanyActor, b: ReceiptInput): Promise<{ ok: true }> {
    if (b.date > businessDay()) refuse('PAID_FUTURE');
    const total = b.parts.reduce((n, p) => n + p.amount, 0);
    const money = total - b.withheld;
    if (money < 0 || (money > 0 && !b.accountId === !b.cheque)) refuse('PAYMENT_ACCOUNT');
    await asRefusal(
      () =>
        this.db.transaction(async (tx) => {
          await this.books.lock(tx, a.companyId);
          const owed = await this.books.accountFor(tx, a.companyId, 'DEVELOPERS');
          // The tax comes off the first parts, because one receipt is one entry or one cheque.
          const taxed: Array<{ id: string; amount: number }> = [];
          const paid: Array<{ id: string; amount: number }> = [];
          let tax = b.cheque ? b.withheld : 0;
          for (const p of [...b.parts].sort((x, y) => x.id.localeCompare(y.id))) {
            const t = Math.min(tax, p.amount);
            tax -= t;
            if (t) taxed.push({ id: p.id, amount: t });
            if (p.amount > t) paid.push({ id: p.id, amount: p.amount - t });
          }
          if (b.cheque) {
            if (money) {
              const { id } = await this.cheques.addIn(tx, a, { direction: 'IN', opening: false, number: b.cheque.number, bank: b.cheque.bank, party: b.payer, amount: money, dueDate: b.cheque.dueDate, date: b.date, fromAccountId: owed, bankAccountId: null });
              await this.link(tx, a, { chequeId: id }, paid);
            }
            if (b.withheld) await this.bookReceipt(tx, a, b, owed, [{ accountId: await this.books.accountFor(tx, a.companyId, 'TAX_WITHHELD'), amount: b.withheld }], taxed);
            return;
          }
          const lines: Array<{ accountId: string; amount: number }> = [];
          if (money) {
            const [acc] = await tx.select().from(financeAccounts).where(and(eq(financeAccounts.id, b.accountId!), eq(financeAccounts.companyId, a.companyId)));
            if (!acc?.isLeaf || acc.moneyKind !== 'CASH') refuse('PAYMENT_ACCOUNT');
            lines.push({ accountId: acc.id, amount: money });
          }
          if (b.withheld) lines.push({ accountId: await this.books.accountFor(tx, a.companyId, 'TAX_WITHHELD'), amount: b.withheld });
          await this.bookReceipt(tx, a, b, owed, lines, paid);
        }),
      CHEQUE_CLASHES,
    );
    return { ok: true };
  }

  private async bookReceipt(tx: Tx, a: CompanyActor, b: ReceiptInput, owed: string, lines: Array<{ accountId: string; amount: number }>, parts: ReceiptInput['parts']) {
    const e = await this.entries.bookCommission(tx, a, { date: b.date, memo: b.payer, lines: [...lines, { accountId: owed, amount: -lines.reduce((n, l) => n + l.amount, 0) }] });
    await this.link(tx, a, { entryId: e.id }, parts);
  }

  private async link(tx: Tx, a: CompanyActor, by: { entryId: string } | { chequeId: string }, parts: ReceiptInput['parts']) {
    const [r] = await tx.insert(commissionReceipts).values({ companyId: a.companyId, ...by }).returning({ id: commissionReceipts.id });
    await tx.insert(commissionReceiptParts).values(parts.map((p) => ({ receiptId: r.id, partId: p.id, amount: p.amount })));
  }

  // ---------- agreements ----------

  async terms(a: CompanyActor, db: DbOrTx = this.db): Promise<TermsItem[]> {
    const { rows } = await db.execute(sql`
      select t.id, t.rate, t.parts, t.updated_at, d.id as developer_id, d.name as developer, p.id as project_id, p.name as project, u.name as by_name
        from commission_terms t join developers d on d.id = t.developer_id left join projects p on p.id = t.project_id join users u on u.id = t.updated_by
       where t.company_id = ${a.companyId} order by lower(d.name), p.name nulls first limit 1000`);
    return rows.map((r) => ({
      id: r.id as string,
      developer: { id: r.developer_id as string, name: r.developer as string },
      project: r.project_id ? { id: r.project_id as string, name: r.project as string } : null,
      rate: r.rate as number,
      parts: r.parts as TermPart[],
      updatedByName: r.by_name as string,
      updatedAt: new Date(r.updated_at as string).toISOString(),
    }));
  }

  async setTerms(a: CompanyActor, b: TermsInput): Promise<TermsItem[]> {
    if (b.parts.reduce((n, p) => n + p.share, 0) !== 10_000 || b.parts.some((p, n) => n > 0 && p.clientPercent < b.parts[n - 1].clientPercent)) refuse('COMMISSION_PARTS');
    await this.db.transaction(async (tx) => {
      const [d] = await tx.select().from(developers).where(and(eq(developers.id, b.developerId), eq(developers.companyId, a.companyId)));
      if (!d) throw new NotFoundException('Developer not found');
      const [p] = b.projectId ? await tx.select().from(projects).where(and(eq(projects.id, b.projectId), eq(projects.developerId, d.id))) : [];
      if (b.projectId && !p) throw new NotFoundException('Project not found');
      const set = { rate: b.rate, parts: b.parts, updatedBy: a.userId, updatedAt: new Date() };
      await tx
        .insert(commissionTerms)
        .values({ companyId: a.companyId, developerId: d.id, projectId: b.projectId, ...set })
        .onConflictDoUpdate({ target: [commissionTerms.developerId, commissionTerms.projectId], set });
      await this.books.log(tx, a, 'TERMS_SET', { developer: p ? `${d.name}, ${p.name}` : d.name, rate: b.rate });
    });
    await this.filler.sweep(a.companyId);
    return this.terms(a);
  }

  async removeTerms(a: CompanyActor, id: string): Promise<TermsItem[]> {
    const t = (await this.terms(a)).find((x) => x.id === id);
    if (!t) throw new NotFoundException('Terms not found');
    await this.db.transaction(async (tx) => {
      await tx.delete(commissionTerms).where(eq(commissionTerms.id, id));
      await this.books.log(tx, a, 'TERMS_REMOVED', { developer: t.project ? `${t.developer.name}, ${t.project.name}` : t.developer.name });
    });
    return this.terms(a);
  }
}

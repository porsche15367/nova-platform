import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, eq, ilike, or, sql } from 'drizzle-orm';
import { monthEnd, supplierKey, westernDigits, type InvoiceAges, type Page, type SupplierDetail, type SupplierInput, type SupplierItem, type SupplierStatement, type SupplierSummary } from '@nova/shared';
import type { CompanyActor } from '../auth/decorators';
import { keyset, type Key } from '../common/page';
import { businessDay } from '../common/time';
import { DB } from '../common/tokens';
import type { Db, DbOrTx } from '../database/db';
import { financeSuppliers } from '../database/schema';
import { BooksService } from './books.service';
import { asRefusal, refuse } from './finance.errors';

type Supplier = typeof financeSuppliers.$inferSelect;
const KEYS: Key[] = [
  { col: financeSuppliers.name, dir: 'asc', cast: 'text' },
  { col: financeSuppliers.id, dir: 'asc', cast: 'uuid' },
];
const CLASHES = { finance_suppliers_name_uq: 'SUPPLIER_TAKEN', finance_suppliers_tax_uq: 'SUPPLIER_TAX_TAKEN' } as const;
const ROWS_MAX = 1000;

/** What payments have paid of invoice `i`. A given cheque counts as paid, as it does in the books, until it bounces. */
export const PAID = sql`(select coalesce(sum(s.amount), 0) from finance_settlements s join finance_payments p on p.id = s.payment_id where s.invoice_id = i.id and p.status = 'PAID' and finance_payment_live(p.id))`;

/** The companies and people Nova buys from. Each has one account with the company, inside "Owed to suppliers". */
@Injectable()
export class SuppliersService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly books: BooksService,
  ) {}

  /** Unpaid invoices by how late they are, per supplier. */
  private async ages(a: CompanyActor, ids?: string[]): Promise<Map<string, InvoiceAges>> {
    if (ids && !ids.length) return new Map();
    const today = businessDay();
    const r = await this.db.execute(sql`
      with u as (
        select i.supplier_id, i.amount - ${PAID} as owed, ${today}::date - i.due_date as late
          from finance_invoices i where i.company_id = ${a.companyId} and i.status = 'OPEN' ${ids ? sql`and i.supplier_id = any(${sql.param(ids)}::uuid[])` : sql``})
      select supplier_id,
             coalesce(sum(owed) filter (where late <= 0), 0) as not_due, coalesce(sum(owed) filter (where late between 1 and 30), 0) as days30,
             coalesce(sum(owed) filter (where late between 31 and 60), 0) as days60, coalesce(sum(owed) filter (where late between 61 and 90), 0) as days90,
             coalesce(sum(owed) filter (where late > 90), 0) as older
        from u group by supplier_id`);
    return new Map(r.rows.map((x) => [x.supplier_id as string, { notDue: Number(x.not_due), days30: Number(x.days30), days60: Number(x.days60), days90: Number(x.days90), older: Number(x.older) }]));
  }

  /** What the company owes each supplier: their invoices less what it paid, whether or not it was for an invoice. */
  private async owed(a: CompanyActor, ids?: string[], before?: string): Promise<Map<string, number>> {
    if (ids && !ids.length) return new Map();
    const only = (col: ReturnType<typeof sql>) => (ids ? sql`and ${col} = any(${sql.param(ids)}::uuid[])` : sql``);
    const r = await this.db.execute(sql`
      select supplier_id, sum(n) as owed from (
        select e.supplier_id, -l.amount as n
          from finance_entries e join finance_lines l on l.entry_id = e.id join finance_accounts x on x.id = l.account_id and x.purpose = 'SUPPLIERS'
         where e.company_id = ${a.companyId} and e.status = 'POSTED' and e.supplier_id is not null ${only(sql`e.supplier_id`)} ${before ? sql`and e.entry_date < ${before}` : sql``}
        union all
        select supplier_id, amount from finance_invoices where company_id = ${a.companyId} and opening and status = 'OPEN' ${only(sql`supplier_id`)}
      ) m group by supplier_id`);
    return new Map(r.rows.map((x) => [x.supplier_id as string, Number(x.owed)]));
  }

  private async items(a: CompanyActor, rows: Supplier[]): Promise<Array<SupplierItem & { ages: InvoiceAges }>> {
    const ids = rows.map((r) => r.id);
    const [owed, ages] = await Promise.all([this.owed(a, ids), this.ages(a, ids)]);
    return rows.map((r) => {
      const g = ages.get(r.id) ?? NONE;
      return { id: r.id, name: r.name, taxNumber: r.taxNumber, phone: r.phone, active: r.active, owed: owed.get(r.id) ?? 0, overdue: late(g), ages: g };
    });
  }

  async list(a: CompanyActor, q: { q?: string; active?: boolean; limit?: number; cursor?: string }): Promise<Page<SupplierItem>> {
    const k = keyset(KEYS, q, { q: q.q, active: q.active });
    const text = westernDigits(q.q ?? '').trim().replace(/[%_\\]/g, '');
    const key = supplierKey(text);
    const rows = await this.db
      .select({ supplier: financeSuppliers, ...k.select })
      .from(financeSuppliers)
      .where(
        and(
          eq(financeSuppliers.companyId, a.companyId),
          q.active === undefined ? undefined : eq(financeSuppliers.active, q.active),
          text ? or(ilike(financeSuppliers.name, `%${text}%`), key ? ilike(financeSuppliers.nameKey, `%${key}%`) : undefined, eq(financeSuppliers.taxNumber, text), ilike(financeSuppliers.phone, `%${text}%`)) : undefined,
          k.where,
        ),
      )
      .orderBy(...k.orderBy)
      .limit(k.limit);
    const page = k.page(rows, (r) => r.supplier);
    return { ...page, items: (await this.items(a, page.items)).map(({ ages: _, ...s }) => s) };
  }

  async summary(a: CompanyActor): Promise<SupplierSummary> {
    const [ages, owed, books] = await Promise.all([
      this.ages(a),
      this.owed(a),
      this.db.execute(sql`select coalesce(sum(t.credit - t.debit), 0) as n from finance_month_totals t join finance_accounts x on x.id = t.account_id where t.company_id = ${a.companyId} and x.purpose = 'SUPPLIERS'`),
    ]);
    const total = { ...NONE };
    for (const g of ages.values()) for (const k of Object.keys(total) as Array<keyof InvoiceAges>) total[k] += g[k];
    return { ages: total, books: Number(books.rows[0].n), suppliers: [...owed.values()].reduce((n, x) => n + x, 0) };
  }

  private async one(db: DbOrTx, a: CompanyActor, id: string): Promise<Supplier> {
    const [s] = await db.select().from(financeSuppliers).where(and(eq(financeSuppliers.id, id), eq(financeSuppliers.companyId, a.companyId)));
    if (!s) throw new NotFoundException('Supplier not found');
    return s;
  }

  async get(a: CompanyActor, id: string): Promise<SupplierDetail> {
    const [item] = await this.items(a, [await this.one(this.db, a, id)]);
    return { ...item, ahead: await this.ahead(id) };
  }

  /** Paid to them, and not used on an invoice yet. */
  async ahead(supplierId: string): Promise<SupplierDetail['ahead']> {
    const r = await this.db.execute(sql`
      select * from (
        select p.id, p.number, p.paid_on::text as paid_on,
               (select coalesce(sum(l.amount), 0) from finance_payment_lines l join finance_accounts x on x.id = l.account_id where l.payment_id = p.id and x.purpose = 'SUPPLIERS')
               - (select coalesce(sum(amount), 0) from finance_settlements where payment_id = p.id) as rest
          from finance_payments p where p.supplier_id = ${supplierId} and p.status = 'PAID' and finance_payment_live(p.id)) x
       where rest > 0 order by number limit 50`);
    return r.rows.map((x) => ({ paymentId: x.id as string, number: x.number as number, paidOn: x.paid_on as string, left: Number(x.rest) }));
  }

  async statement(a: CompanyActor, id: string, q: { from: string; to: string }): Promise<SupplierStatement> {
    await this.one(this.db, a, id);
    const first = `${q.from}-01`;
    const opening = (await this.owed(a, [id], first)).get(id) ?? 0;
    const r = await this.db.execute(sql`
      select e.id, e.number, e.entry_date::text as date, e.memo, coalesce(e.invoice_id, u.invoice_id) as invoice_id, -sum(l.amount) as amount
        from finance_entries e join finance_lines l on l.entry_id = e.id join finance_accounts x on x.id = l.account_id and x.purpose = 'SUPPLIERS'
        left join finance_entries u on u.id = e.reverses_entry_id
       where e.supplier_id = ${id} and e.status = 'POSTED' and e.entry_date between ${first} and ${monthEnd(q.to)}
       group by e.id, u.invoice_id having sum(l.amount) <> 0 order by e.entry_date, e.number limit ${ROWS_MAX}`);
    let balance = opening;
    const rows = r.rows.map((x) => {
      const amount = Number(x.amount);
      balance += amount;
      return { id: x.id as string, date: x.date as string, memo: x.memo as string, amount, balance, entry: { id: x.id as string, number: x.number as number }, invoiceId: x.invoice_id as string | null };
    });
    return { opening, closing: balance, rows };
  }

  async add(a: CompanyActor, b: SupplierInput): Promise<{ id: string }> {
    return asRefusal(
      () =>
        this.db.transaction(async (tx) => {
          await this.books.lock(tx, a.companyId);
          const [s] = await tx
            .insert(financeSuppliers)
            .values({ companyId: a.companyId, name: b.name, nameKey: supplierKey(b.name), taxNumber: b.taxNumber || null, phone: b.phone || null })
            .returning({ id: financeSuppliers.id });
          await this.books.log(tx, a, 'SUPPLIER_ADDED', { supplierId: s.id, supplier: b.name });
          return s;
        }),
      CLASHES,
    );
  }

  async change(a: CompanyActor, id: string, b: Partial<SupplierInput> & { active?: boolean }) {
    await asRefusal(
      () =>
        this.db.transaction(async (tx) => {
          await this.books.lock(tx, a.companyId);
          const was = await this.one(tx, a, id);
          if (b.active === false && was.active) {
            const [now] = await this.items(a, [was]);
            if (now.owed !== 0 || now.overdue + now.ages.notDue !== 0) refuse('HAS_BALANCE');
          }
          const [now] = await tx
            .update(financeSuppliers)
            .set({
              name: b.name ?? was.name,
              nameKey: supplierKey(b.name ?? was.name),
              taxNumber: b.taxNumber === undefined ? was.taxNumber : b.taxNumber || null,
              phone: b.phone === undefined ? was.phone : b.phone || null,
              active: b.active ?? was.active,
            })
            .where(eq(financeSuppliers.id, id))
            .returning();
          await this.books.log(tx, a, 'SUPPLIER_CHANGED', { supplierId: id, supplier: now.name, was: was.name, taxNumber: now.taxNumber, wasTaxNumber: was.taxNumber, active: now.active });
        }),
      CLASHES,
    );
    return { ok: true };
  }
}

const NONE: InvoiceAges = { notDue: 0, days30: 0, days60: 0, days90: 0, older: 0 };
const late = (g: InvoiceAges) => g.days30 + g.days60 + g.days90 + g.older;

import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { monthEnd, TAX_LISTS, type SupplierTaxKind, type TaxLine, type TaxList, type TaxMonth } from '@nova/shared';
import type { CompanyActor } from '../auth/decorators';
import { DB } from '../common/tokens';
import type { Db } from '../database/db';
import { BooksService } from './books.service';

/** What a month's tax return is filled from: every entry on the tax accounts, sorted by what it is. */
@Injectable()
export class TaxReportService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly books: BooksService,
  ) {}

  async month(a: CompanyActor, month: string): Promise<TaxMonth> {
    const b = await this.books.find(a.companyId);
    if (`${month}-01` < b.startDate) month = b.startDate.slice(0, 7);
    const [first, last] = [`${month}-01`, monthEnd(month)];
    const [entries, totals] = await Promise.all([
      // `o` is the entry itself, or the one it undoes: that says what it is about. Opening balances belong to no month,
      // and an entry that sets one VAT account against the other is not a sale or a purchase.
      this.db.execute(sql`
        select x.purpose, e.id, e.number, e.entry_date::text as date, e.memo, sum(l.amount) as amount, p.held_kind, p.id is not null as is_payment,
               i.id as invoice_id, i.supplier_number, i.tax_id, coalesce(s.name, d.developer) as party, s.tax_number
          from finance_entries e join finance_lines l on l.entry_id = e.id join finance_accounts x on x.id = l.account_id
          join finance_entries o on o.id = coalesce(e.reverses_entry_id, e.id)
          left join finance_cheques q on q.id = o.cheque_id
          left join finance_payments p on p.id = coalesce(o.payment_id, q.payment_id)
          left join finance_invoices i on i.id = o.invoice_id
          left join finance_suppliers s on s.id = coalesce(i.supplier_id, p.supplier_id)
          left join lateral (
            select nullif(trim(d.developer), '') as developer from commission_parts c join deals d on d.id = c.deal_id
             where c.id = o.vat_part_id or c.id in (select rp.part_id from commission_receipts r join commission_receipt_parts rp on rp.receipt_id = r.id where r.entry_id = o.id)
             limit 1) d on true
         where e.company_id = ${a.companyId} and e.status = 'POSTED' and e.entry_date between ${first} and ${last} and o.source <> 'OPENING'
           and x.purpose in ('VAT_OUT', 'VAT_IN', 'TAX_HELD', 'TAX_WITHHELD')
           and not (x.purpose in ('VAT_OUT', 'VAT_IN') and 2 = (select count(distinct y.purpose) from finance_lines m join finance_accounts y on y.id = m.account_id where m.entry_id = o.id and y.purpose in ('VAT_OUT', 'VAT_IN')))
         group by x.purpose, e.id, p.id, i.id, s.id, d.developer having sum(l.amount) <> 0
         order by e.entry_date, e.number`),
      this.db.execute(sql`
        select x.purpose, sum(t.debit - t.credit) as n from finance_month_totals t join finance_accounts x on x.id = t.account_id
         where t.company_id = ${a.companyId} and x.purpose in ('VAT_OUT', 'VAT_IN', 'TAX_HELD', 'TAX_WITHHELD') and t.month <= ${first} group by x.purpose`),
    ]);
    const lists = Object.fromEntries(TAX_LISTS.map((k) => [k, []])) as unknown as Record<TaxList, TaxLine[]>;
    for (const r of entries.rows) {
      const n = Number(r.amount);
      // Money that leaves to settle a tax account goes to the Tax Authority. A supplier's payment adds to it instead.
      const list: TaxList =
        r.purpose === 'VAT_IN' ? 'bought' : r.purpose === 'TAX_WITHHELD' ? 'withheld' : r.is_payment && !r.held_kind ? 'paid' : r.purpose === 'VAT_OUT' ? 'charged' : 'held';
      lists[list].push({
        entryId: r.id as string,
        number: r.number as number,
        date: r.date as string,
        memo: r.memo as string,
        amount: list === 'charged' || list === 'held' ? -n : n,
        party: r.party as string | null,
        taxNumber: r.tax_number as string | null,
        invoice: r.invoice_id ? { id: r.invoice_id as string, number: r.supplier_number as string } : null,
        taxId: r.tax_id as string | null,
        kind: r.held_kind as SupplierTaxKind | null,
      });
    }
    const sum = (l: TaxLine[]) => l.reduce((n, x) => n + x.amount, 0);
    const claimable = sum(lists.bought.filter((x) => x.taxId));
    const balance = (purpose: string) => Number(totals.rows.find((r) => r.purpose === purpose)?.n ?? 0);
    return {
      month,
      lists,
      totals: Object.fromEntries(TAX_LISTS.map((k) => [k, sum(lists[k])])) as Record<TaxList, number>,
      claimable,
      vatDue: sum(lists.charged) - claimable,
      balances: { vatToPay: 0 - balance('VAT_OUT'), heldToPay: 0 - balance('TAX_HELD'), vatToRecover: balance('VAT_IN'), withheld: balance('TAX_WITHHELD') },
    };
  }
}

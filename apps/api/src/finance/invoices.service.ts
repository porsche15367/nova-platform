import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, eq, ilike, inArray, ne, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { invoiceKey, invoiceLike, takesCosts, type InvoiceDetail, type InvoiceFilter, type InvoiceInput, type InvoiceItem, type Page } from '@nova/shared';
import type { CompanyActor } from '../auth/decorators';
import { keyset, type Key } from '../common/page';
import { addDays, businessDay } from '../common/time';
import { DB } from '../common/tokens';
import type { Db, Tx } from '../database/db';
import { financeAccounts, financeBooks, financeEntries, financeInvoiceLines, financeInvoices, financePayments, financeSettlements, financeSuppliers, users } from '../database/schema';
import { BooksService } from './books.service';
import { EntriesService } from './entries.service';
import { asRefusal, refuse } from './finance.errors';
import { SuppliersService } from './suppliers.service';

const DUE_FIRST: Key[] = [
  { col: financeInvoices.dueDate, dir: 'asc', cast: 'date' },
  { col: financeInvoices.number, dir: 'asc', cast: 'int' },
];
const NEWEST: Key[] = [{ col: financeInvoices.number, dir: 'desc', cast: 'int' }];
const CLASHES = { finance_invoices_supplier_uq: 'INVOICE_TAKEN', finance_invoices_tax_uq: 'INVOICE_TAX_TAKEN' } as const;
const undo = alias(financeEntries, 'undo');

/** Live payments on an invoice: paid, or still on their way. A given cheque counts as paid, as it does in the books. */
const settled = (paid: boolean) =>
  sql<number>`(select coalesce(sum(s.amount), 0) from finance_settlements s join finance_payments p on p.id = s.payment_id
    where s.invoice_id = ${financeInvoices.id} and ${paid ? sql`p.status = 'PAID'` : sql`p.status in ('PENDING', 'APPROVED')`} and finance_payment_live(p.id))`.mapWith(Number);
const PAID = settled(true);
const VAT = sql<number>`(select coalesce(sum(l.amount), 0) from finance_invoice_lines l join finance_accounts x on x.id = l.account_id where l.invoice_id = ${financeInvoices.id} and x.purpose = 'VAT_IN')`.mapWith(Number);

/** Invoices from suppliers. Saving one books it; a mistake is voided, which undoes its entry and frees its number. */
@Injectable()
export class InvoicesService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly books: BooksService,
    private readonly entries: EntriesService,
    private readonly suppliers: SuppliersService,
  ) {}

  private select<X extends Parameters<typeof this.db.select>[0]>(extra: X) {
    return this.db
      .select({ invoice: financeInvoices, supplierName: financeSuppliers.name, vat: VAT, paid: PAID, pending: settled(false), ...extra })
      .from(financeInvoices)
      .innerJoin(financeSuppliers, eq(financeSuppliers.id, financeInvoices.supplierId));
  }

  async list(a: CompanyActor, q: { filter?: InvoiceFilter; supplierId?: string; q?: string; limit?: number; cursor?: string }): Promise<Page<InvoiceItem>> {
    const unpaid = q.filter === 'UNPAID' || q.filter === 'OVERDUE';
    const k = keyset(unpaid ? DUE_FIRST : NEWEST, q, { filter: q.filter, supplierId: q.supplierId, q: q.q });
    const text = q.q?.trim().replace(/^#/, '').replace(/[%_\\]/g, '');
    const key = invoiceKey(text ?? '');
    const rows = await this.select(k.select)
      .where(
        and(
          eq(financeInvoices.companyId, a.companyId),
          q.supplierId ? eq(financeInvoices.supplierId, q.supplierId) : undefined,
          q.filter ? eq(financeInvoices.status, q.filter === 'VOID' ? 'VOID' : 'OPEN') : undefined,
          unpaid ? sql`${financeInvoices.amount} > ${PAID}` : undefined,
          q.filter === 'OVERDUE' ? sql`${financeInvoices.dueDate} < ${businessDay()}` : undefined,
          q.filter === 'PAID' ? sql`${financeInvoices.amount} <= ${PAID}` : undefined,
          text ? or(ilike(financeSuppliers.name, `%${text}%`), ilike(financeInvoices.memo, `%${text}%`), key ? ilike(financeInvoices.numberKey, `%${key}%`) : undefined) : undefined,
          k.where,
        ),
      )
      .orderBy(...k.orderBy)
      .limit(k.limit);
    return k.page(rows, toItem);
  }

  async get(a: CompanyActor, id: string): Promise<InvoiceDetail> {
    const [r] = await this.select({ createdByName: users.name, entryId: financeEntries.id, entryNumber: financeEntries.number, entryDate: financeEntries.entryDate, undoId: undo.id, undoNumber: undo.number })
      .innerJoin(users, eq(users.id, financeInvoices.createdBy))
      .leftJoin(financeEntries, eq(financeEntries.invoiceId, financeInvoices.id))
      .leftJoin(undo, eq(undo.reversesEntryId, financeEntries.id))
      .where(and(eq(financeInvoices.id, id), eq(financeInvoices.companyId, a.companyId)));
    if (!r) throw new NotFoundException('Invoice not found');
    const [lines, payments, ahead] = await Promise.all([
      this.db
        .select({ accountId: financeInvoiceLines.accountId, accountCode: financeAccounts.code, accountNameEn: financeAccounts.nameEn, accountNameAr: financeAccounts.nameAr, amount: financeInvoiceLines.amount, memo: financeInvoiceLines.memo })
        .from(financeInvoiceLines)
        .innerJoin(financeAccounts, eq(financeAccounts.id, financeInvoiceLines.accountId))
        .where(eq(financeInvoiceLines.invoiceId, id))
        .orderBy(asc(financeInvoiceLines.position)),
      this.db
        .select({ id: financePayments.id, number: financePayments.number, status: financePayments.status, paidOn: financePayments.paidOn, amount: financeSettlements.amount })
        .from(financeSettlements)
        .innerJoin(financePayments, eq(financePayments.id, financeSettlements.paymentId))
        .where(and(eq(financeSettlements.invoiceId, id), sql`finance_payment_live(${financePayments.id})`))
        .orderBy(asc(financePayments.number)),
      this.suppliers.ahead(r.invoice.supplierId),
    ]);
    const item = toItem(r);
    return {
      ...item,
      taxId: r.invoice.taxId,
      createdByName: r.createdByName,
      createdAt: r.invoice.createdAt.toISOString(),
      lines,
      entry: r.entryId ? { id: r.entryId, number: r.entryNumber!, date: r.entryDate! } : null,
      voidedBy: r.undoId ? { id: r.undoId, number: r.undoNumber! } : null,
      payments,
      ahead: item.left > 0 ? ahead : [],
    };
  }

  /** The same number again is refused. One that only looks the same is saved once the accountant says it is another. */
  private async assertNew(tx: Tx, a: CompanyActor, b: InvoiceInput, key: string, amount: number) {
    const taxId = b.taxId?.toUpperCase();
    const near = await tx
      .select({ id: financeInvoices.id, number: financeInvoices.number, supplierNumber: financeInvoices.supplierNumber, supplierId: financeInvoices.supplierId, key: financeInvoices.numberKey, taxId: financeInvoices.taxId, date: financeInvoices.date, amount: financeInvoices.amount })
      .from(financeInvoices)
      .where(
        and(
          eq(financeInvoices.companyId, a.companyId),
          ne(financeInvoices.status, 'VOID'),
          or(
            and(eq(financeInvoices.supplierId, b.supplierId), or(eq(financeInvoices.numberLike, invoiceLike(key)), and(eq(financeInvoices.amount, amount), eq(financeInvoices.date, b.date)))),
            taxId ? eq(financeInvoices.taxId, taxId) : undefined,
          ),
        ),
      )
      .limit(50);
    const show = (x: (typeof near)[number]) => ({ invoice: { id: x.id, number: x.number, supplierNumber: x.supplierNumber, date: x.date, amount: x.amount } });
    const same = near.find((x) => x.supplierId === b.supplierId && x.key === key);
    if (same) refuse('INVOICE_TAKEN', show(same));
    const tax = near.find((x) => taxId && x.taxId === taxId);
    if (tax) refuse('INVOICE_TAX_TAKEN', show(tax));
    // INV145 may be 145 typed in full, but A145 and B145 are two series.
    const letters = (k: string) => k.replace(/[\d/]/g, '');
    const alike = near.find((x) => (x.amount === amount && x.date === b.date) || !letters(x.key) || !letters(key) || letters(x.key) === letters(key));
    if (alike && !b.sure) refuse('INVOICE_SIMILAR', show(alike));
  }

  async add(a: CompanyActor, b: InvoiceInput): Promise<{ id: string; number: number }> {
    const key = invoiceKey(b.supplierNumber);
    return asRefusal(
      () =>
        this.db.transaction(async (tx) => {
          const books = await this.books.lock(tx, a.companyId);
          const [s] = await tx.select().from(financeSuppliers).where(and(eq(financeSuppliers.id, b.supplierId), eq(financeSuppliers.companyId, a.companyId)));
          if (!s) throw new NotFoundException('Supplier not found');
          if (!s.active) refuse('SUPPLIER_CLOSED');
          const opening = !!b.opening;
          const amount = opening ? (b.amount ?? 0) : b.lines.reduce((n, l) => n + l.amount, 0);
          if (!amount) refuse('INVOICE_LINES');
          if (b.date > businessDay()) refuse('PAID_FUTURE');
          if (opening && b.date >= books.startDate) refuse('OPENING_DATE');
          await this.assertNew(tx, a, b, key, amount);
          const payable = await this.books.accountFor(tx, a.companyId, 'SUPPLIERS');
          if (!opening) {
            const ids = [...new Set(b.lines.map((l) => l.accountId))];
            const accounts = await tx.select().from(financeAccounts).where(and(eq(financeAccounts.companyId, a.companyId), inArray(financeAccounts.id, ids)));
            if (accounts.length !== ids.length || accounts.some((x) => !x.isLeaf)) refuse('NOT_LEAF');
            if (accounts.some((x) => x.moneyKind || !takesCosts(x.purpose))) refuse('INVOICE_LINES');
          }
          await tx.update(financeBooks).set({ nextInvoiceNumber: books.nextInvoiceNumber + 1 }).where(eq(financeBooks.companyId, a.companyId));
          const [i] = await tx
            .insert(financeInvoices)
            .values({
              companyId: a.companyId,
              number: books.nextInvoiceNumber,
              supplierId: b.supplierId,
              supplierNumber: b.supplierNumber,
              numberKey: key,
              numberLike: invoiceLike(key),
              status: opening ? 'OPEN' : 'NEW',
              opening,
              date: b.date,
              dueDate: b.dueDate,
              memo: b.memo,
              amount,
              taxId: b.taxId?.toUpperCase() || null,
              createdBy: a.userId,
            })
            .returning();
          if (!opening) {
            await tx.insert(financeInvoiceLines).values(b.lines.map((l, position) => ({ invoiceId: i.id, companyId: a.companyId, position, accountId: l.accountId, amount: l.amount, memo: l.memo || null })));
            // One that arrives after its month was locked goes into the first open day.
            const open = books.lockedThrough ? addDays(books.lockedThrough, 1) : books.startDate;
            await this.entries.bookInvoice(tx, a, {
              id: i.id,
              date: b.date < open ? open : b.date,
              memo: `${s.name}, ${b.supplierNumber}: ${b.memo}`,
              lines: [...b.lines, { accountId: payable, amount: -amount }],
            });
          }
          return { id: i.id, number: i.number };
        }),
      CLASHES,
    );
  }

  /** The books first, then the invoice: the same order as posting. */
  private async inside(a: CompanyActor, id: string, work: (tx: Tx, i: typeof financeInvoices.$inferSelect) => Promise<unknown>): Promise<InvoiceDetail> {
    await asRefusal(
      () =>
        this.db.transaction(async (tx) => {
          await this.books.lock(tx, a.companyId);
          const [i] = await tx.select().from(financeInvoices).where(and(eq(financeInvoices.id, id), eq(financeInvoices.companyId, a.companyId)));
          if (!i) throw new NotFoundException('Invoice not found');
          if (i.status !== 'OPEN') refuse('INVOICE_STATE');
          await work(tx, i);
        }),
      CLASHES,
    );
    return this.get(a, id);
  }

  change(a: CompanyActor, id: string, b: { dueDate?: string; taxId?: string | null }) {
    return this.inside(a, id, (tx, i) =>
      tx
        .update(financeInvoices)
        .set({ dueDate: b.dueDate ?? i.dueDate, taxId: b.taxId === undefined ? i.taxId : b.taxId?.toUpperCase() || null })
        .where(eq(financeInvoices.id, id)),
    );
  }

  void(a: CompanyActor, id: string, reason: string) {
    return this.inside(a, id, async (tx, i) => {
      if (i.opening) return tx.update(financeInvoices).set({ status: 'VOID' }).where(eq(financeInvoices.id, id));
      const [e] = await tx.select({ id: financeEntries.id }).from(financeEntries).where(eq(financeEntries.invoiceId, id));
      // Undoing the entry voids the invoice (0025_supplier_rules.sql).
      return this.entries.reverseIn(tx, a, e.id, { date: businessDay(), reason });
    });
  }

  settle(a: CompanyActor, id: string, b: { paymentId: string; amount: number }) {
    return this.inside(a, id, async (tx, i) => {
      const p = await this.paidOne(tx, a, b.paymentId);
      // The payment may already cover part of this invoice.
      const [was] = await tx
        .delete(financeSettlements)
        .where(and(eq(financeSettlements.paymentId, p.id), eq(financeSettlements.invoiceId, id)))
        .returning();
      await tx.insert(financeSettlements).values({ companyId: a.companyId, paymentId: p.id, invoiceId: id, amount: b.amount + (was?.amount ?? 0) });
      await this.books.log(tx, a, 'INVOICE_SETTLED', { invoiceId: id, invoice: i.supplierNumber, paymentId: p.id, number: p.number, payee: p.payee, amount: b.amount });
    });
  }

  /** Takes a payment off the invoice. The money stays with the supplier, paid ahead. */
  unsettle(a: CompanyActor, id: string, paymentId: string) {
    return this.inside(a, id, async (tx, i) => {
      const p = await this.paidOne(tx, a, paymentId);
      const [was] = await tx
        .delete(financeSettlements)
        .where(and(eq(financeSettlements.paymentId, p.id), eq(financeSettlements.invoiceId, id)))
        .returning();
      if (!was) refuse('INVOICE_STATE');
      await this.books.log(tx, a, 'INVOICE_UNSETTLED', { invoiceId: id, invoice: i.supplierNumber, paymentId: p.id, number: p.number, payee: p.payee, amount: was.amount });
    });
  }

  /** Before it is paid, what a payment covers is part of the payment itself. */
  private async paidOne(tx: Tx, a: CompanyActor, id: string) {
    const [p] = await tx.select().from(financePayments).where(and(eq(financePayments.id, id), eq(financePayments.companyId, a.companyId)));
    if (!p) throw new NotFoundException('Payment not found');
    if (p.status !== 'PAID') refuse('PAYMENT_STATE');
    return p;
  }
}

function toItem(r: { invoice: typeof financeInvoices.$inferSelect; supplierName: string; vat: number; paid: number; pending: number }): InvoiceItem {
  const i = r.invoice;
  const open = i.status === 'OPEN';
  return {
    id: i.id,
    number: i.number,
    supplierNumber: i.supplierNumber,
    supplier: { id: i.supplierId, name: r.supplierName },
    status: i.status,
    date: i.date,
    dueDate: i.dueDate,
    memo: i.memo,
    amount: i.amount,
    vat: r.vat,
    paid: r.paid,
    pending: r.pending,
    left: open ? i.amount - r.paid - r.pending : 0,
    overdue: open && r.paid < i.amount && i.dueDate < businessDay(),
    opening: i.opening,
  };
}

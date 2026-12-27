// The books: accounts, entries, lines and month totals.
import { sql } from 'drizzle-orm';
import { bigint, bigserial, boolean, check, date, foreignKey, index, integer, jsonb, pgEnum, pgTable, primaryKey, text, timestamp, unique, uniqueIndex, uuid, type AnyPgColumn } from 'drizzle-orm/pg-core';
import { ACCOUNT_TYPES, ENTRY_SOURCES, ENTRY_STATUSES, MONEY_KINDS, type AccountPurpose, type FinanceEventItem, type ChequeStep, type FinanceEventType } from '@nova/shared';
import { companyId, createdAt, id } from './base';
import { commissionParts } from './commissions';
import { financeCheques, financeInvoices, financePayments, financeSuppliers } from './finance-payments';
import { users } from './org';
import { payrollRuns } from './payroll';

// ---------- Finance ----------
// The rules that must never break (balanced entries, only leaves take entries, posted entries never change,
// locked months, no money out without approval) are enforced by the triggers in 0015_finance_rules.sql.

export const accountTypeEnum = pgEnum('account_type', ACCOUNT_TYPES);
export const moneyKindEnum = pgEnum('money_kind', MONEY_KINDS);
export const entryStatusEnum = pgEnum('entry_status', ENTRY_STATUSES);
export const entrySourceEnum = pgEnum('entry_source', ENTRY_SOURCES);

/** One row per company that keeps its books here. Posting and month locking take turns on this row. */
export const financeBooks = pgTable('finance_books', {
  companyId: companyId().primaryKey(),
  /** First day the books cover, always the 1st of a month. Opening balances are dated the day before. */
  startDate: date('start_date', { mode: 'string' }).notNull(),
  /** Last day of the last locked month. */
  lockedThrough: date('locked_through', { mode: 'string' }),
  /** The number the next posted entry gets. A counter, not a sequence, so there are no gaps. */
  nextEntryNumber: integer('next_entry_number').notNull().default(1),
  /** The one person who approves money going out. Never someone with the Finance role. */
  approverId: uuid('approver_id').references(() => users.id),
  nextPaymentNumber: integer('next_payment_number').notNull().default(1),
  nextInvoiceNumber: integer('next_invoice_number').notNull().default(1),
  /** The last month whose summary went out, its 1st day. */
  summarySent: date('summary_sent', { mode: 'string' }),
  createdAt: createdAt(),
});

export const financeAccounts = pgTable(
  'finance_accounts',
  {
    id: id(),
    companyId: companyId(),
    parentId: uuid('parent_id'),
    /** Always false: a parent must be a group. Part of the key to the parent, so the database checks it. */
    parentIsLeaf: boolean('parent_is_leaf').notNull().default(false),
    code: text('code').notNull(),
    nameEn: text('name_en').notNull(),
    nameAr: text('name_ar').notNull(),
    type: accountTypeEnum('type').notNull(),
    isLeaf: boolean('is_leaf').notNull(),
    moneyKind: moneyKindEnum('money_kind'),
    /** Cash that is counted by hand, so there is no bank statement to match. */
    cashBox: boolean('cash_box').notNull().default(false),
    /** Set on the accounts Nova books to by itself. */
    purpose: text('purpose').$type<AccountPurpose>(),
    active: boolean('active').notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [
    unique('finance_accounts_leaf_key').on(t.id, t.companyId, t.isLeaf),
    unique('finance_accounts_parent_key').on(t.id, t.companyId, t.type, t.isLeaf),
    unique('finance_accounts_code_uq').on(t.companyId, t.code),
    foreignKey({ name: 'finance_accounts_parent_fk', columns: [t.parentId, t.companyId, t.type, t.parentIsLeaf], foreignColumns: [t.id, t.companyId, t.type, t.isLeaf] }),
    index('finance_accounts_parent_idx').on(t.parentId),
    check('finance_accounts_parent_is_group', sql`not ${t.parentIsLeaf}`),
    uniqueIndex('finance_accounts_purpose_uq').on(t.companyId, t.purpose),
    check('finance_accounts_purpose', sql`${t.purpose} is null or (${t.isLeaf} and ${t.active})`),
  ],
);

export const financeEntries = pgTable(
  'finance_entries',
  {
    id: id(),
    companyId: companyId(),
    /** Set by the database when the entry is posted. */
    number: integer('number'),
    entryDate: date('entry_date', { mode: 'string' }).notNull(),
    memo: text('memo').notNull(),
    status: entryStatusEnum('status').notNull().default('DRAFT'),
    source: entrySourceEnum('source').notNull().default('MANUAL'),
    reversesEntryId: uuid('reverses_entry_id').references((): AnyPgColumn => financeEntries.id),
    /** The approved payment that lets this entry take money out. */
    paymentId: uuid('payment_id').references((): AnyPgColumn => financePayments.id),
    /** The cheque it moves, and how. */
    chequeId: uuid('cheque_id').references((): AnyPgColumn => financeCheques.id),
    chequeStep: text('cheque_step').$type<ChequeStep>(),
    /** The supplier invoice it books. */
    invoiceId: uuid('invoice_id').references((): AnyPgColumn => financeInvoices.id),
    /** The staff cash it settles, by the payment that handed it over. */
    settlesId: uuid('settles_id').references((): AnyPgColumn => financePayments.id),
    /** The part of a deal's commission it records as earned. */
    commissionPartId: uuid('commission_part_id').references((): AnyPgColumn => commissionParts.id),
    /** The part of a commission whose team share it records. */
    sharePartId: uuid('share_part_id').references((): AnyPgColumn => commissionParts.id),
    /** The part of a commission this adds the VAT of. */
    vatPartId: uuid('vat_part_id').references((): AnyPgColumn => commissionParts.id),
    /** The month of salaries it books. */
    payrollRunId: uuid('payroll_run_id').references((): AnyPgColumn => payrollRuns.id),
    /** Whose account it moves. Set by the database from the invoice, payment or cheque behind it. */
    supplierId: uuid('supplier_id').references((): AnyPgColumn => financeSuppliers.id),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
    postedBy: uuid('posted_by').references(() => users.id),
    postedAt: timestamp('posted_at', { withTimezone: true }),
  },
  (t) => [
    unique('finance_entries_company_key').on(t.id, t.companyId),
    unique('finance_entries_number_uq').on(t.companyId, t.number),
    unique('finance_entries_reverses_uq').on(t.reversesEntryId),
    unique('finance_entries_payment_uq').on(t.paymentId),
    index('finance_entries_cheque_idx').on(t.chequeId).where(sql`${t.chequeId} is not null`),
    unique('finance_entries_invoice_uq').on(t.invoiceId),
    index('finance_entries_commission_idx').on(t.commissionPartId).where(sql`${t.commissionPartId} is not null`),
    index('finance_entries_payroll_idx').on(t.payrollRunId).where(sql`${t.payrollRunId} is not null`),
    index('finance_entries_vat_idx').on(t.vatPartId).where(sql`${t.vatPartId} is not null`),
    index('finance_entries_share_idx').on(t.sharePartId).where(sql`${t.sharePartId} is not null`),
    index('finance_entries_settles_idx').on(t.settlesId).where(sql`${t.settlesId} is not null`),
    index('finance_entries_supplier_idx').on(t.supplierId, t.entryDate, t.number).where(sql`${t.supplierId} is not null`),
    index('finance_entries_page_idx').on(t.companyId, t.entryDate.desc().nullsLast(), t.createdAt.desc().nullsLast(), t.id.desc().nullsLast()),
    check('finance_entries_posted', sql`(${t.status} = 'POSTED') = (${t.number} is not null) and (${t.status} = 'POSTED') = (${t.postedAt} is not null) and (${t.status} = 'POSTED') = (${t.postedBy} is not null)`),
    check('finance_entries_reversal', sql`(${t.source} = 'REVERSAL') = (${t.reversesEntryId} is not null)`),
  ],
);

export const financeLines = pgTable(
  'finance_lines',
  {
    id: id(),
    companyId: companyId(),
    entryId: uuid('entry_id').notNull(),
    accountId: uuid('account_id').notNull(),
    /** Always true: part of the key to the account, so a group can't hold a line and a used account can't become a group. */
    accountIsLeaf: boolean('account_is_leaf').notNull().default(true),
    position: integer('position').notNull(),
    /** Piasters: debit positive, credit negative. */
    amount: bigint('amount', { mode: 'number' }).notNull(),
    memo: text('memo'),
  },
  (t) => [
    foreignKey({ name: 'finance_lines_entry_fk', columns: [t.entryId, t.companyId], foreignColumns: [financeEntries.id, financeEntries.companyId] }).onDelete('cascade'),
    foreignKey({ name: 'finance_lines_account_fk', columns: [t.accountId, t.companyId, t.accountIsLeaf], foreignColumns: [financeAccounts.id, financeAccounts.companyId, financeAccounts.isLeaf] }),
    index('finance_lines_entry_idx').on(t.entryId, t.position),
    index('finance_lines_account_idx').on(t.accountId, t.entryId),
    check('finance_lines_leaf', sql`${t.accountIsLeaf}`),
    check('finance_lines_amount', sql`${t.amount} <> 0`),
  ],
);

/** Posted debits and credits per account and month, kept by the posting trigger. Can be rebuilt from the lines. */
export const financeMonthTotals = pgTable(
  'finance_month_totals',
  {
    companyId: companyId(),
    accountId: uuid('account_id')
      .notNull()
      .references(() => financeAccounts.id),
    /** The 1st of the month. */
    month: date('month', { mode: 'string' }).notNull(),
    debit: bigint('debit', { mode: 'number' }).notNull(),
    credit: bigint('credit', { mode: 'number' }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.accountId, t.month] }), index('finance_month_totals_company_idx').on(t.companyId, t.month)],
);

/** Who did what in the books. Append-only. */
export const financeEvents = pgTable(
  'finance_events',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    companyId: companyId(),
    type: text('type').$type<FinanceEventType>().notNull(),
    actorId: uuid('actor_id')
      .notNull()
      .references(() => users.id),
    data: jsonb('data').$type<FinanceEventItem['data']>().notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('finance_events_page_idx').on(t.companyId, t.id.desc().nullsLast())],
);

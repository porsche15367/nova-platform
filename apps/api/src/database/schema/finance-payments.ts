// Money out: payments, cheques, staff cash, regular payments, invoices.
import { sql } from 'drizzle-orm';
import { bigint, bigserial, boolean, check, date, foreignKey, index, integer, jsonb, pgEnum, pgTable, primaryKey, text, timestamp, unique, uniqueIndex, uuid, type AnyPgColumn } from 'drizzle-orm/pg-core';
import { INVOICE_STATUSES, CHEQUE_DIRECTIONS, CHEQUE_STATUSES, PAYMENT_KINDS, PAYMENT_STATUSES, type RegularEvery, type SupplierTaxKind, type PayMethod } from '@nova/shared';
import { companyId, createdAt, id } from './base';
import { financeAccounts, financeEntries, financeLines } from './finance-books';
import { employees } from './hr';
import { users } from './org';
import { employeeAdvances, payrollRuns } from './payroll';

export const paymentKindEnum = pgEnum('payment_kind', PAYMENT_KINDS);
export const paymentStatusEnum = pgEnum('payment_status', PAYMENT_STATUSES);

/** Money about to leave the company. The triggers in 0017_finance_payment_rules.sql tie it to its approval and its entry. */
export const financePayments = pgTable(
  'finance_payments',
  {
    id: id(),
    companyId: companyId(),
    number: integer('number').notNull(),
    kind: paymentKindEnum('kind').notNull().default('PAYMENT'),
    status: paymentStatusEnum('status').notNull().default('PENDING'),
    /** Goes up with every change, so an approval holds only for what was approved. */
    version: integer('version').notNull().default(1),
    payee: text('payee').notNull(),
    memo: text('memo').notNull(),
    /** The cash or bank account it leaves. Null for a reversal, which follows its entry. */
    moneyAccountId: uuid('money_account_id'),
    moneyAccountIsLeaf: boolean('money_account_is_leaf').notNull().default(true),
    amount: bigint('amount', { mode: 'number' }).notNull(),
    alreadyPaid: boolean('already_paid').notNull().default(false),
    dueDate: date('due_date', { mode: 'string' }),
    reversesEntryId: uuid('reverses_entry_id').references((): AnyPgColumn => financeEntries.id),
    paidOn: date('paid_on', { mode: 'string' }),
    reference: text('reference'),
    /** Set when Nova writes a cheque: its number and the account it draws on. The money account is then Cheques given. */
    chequeNumber: text('cheque_number'),
    chequeBankId: uuid('cheque_bank_id').references(() => financeAccounts.id),
    /** The received cheque passed on. The money account is then Cheques received. */
    passChequeId: uuid('pass_cheque_id').references((): AnyPgColumn => financeCheques.id),
    supplierId: uuid('supplier_id').references((): AnyPgColumn => financeSuppliers.id),
    /** Tax held back from the supplier: what for. The amount is the payment's one line below zero. */
    heldKind: text('held_kind').$type<SupplierTaxKind>(),
    /** Staff cash: when the person should bring the receipts. */
    settleBy: date('settle_by', { mode: 'string' }),
    /** Staff cash: who takes it, where the company keeps employee files. */
    staffEmployeeId: uuid('staff_employee_id').references((): AnyPgColumn => employees.id),
    /** Pays this person of the sales team their shares of commission. */
    teamUserId: uuid('team_user_id').references(() => users.id),
    /** The regular payment it was prepared from, and which of its dates it pays. */
    regularId: uuid('regular_id').references((): AnyPgColumn => financeRegulars.id),
    regularDue: date('regular_due', { mode: 'string' }),
    /** Pays the salaries of an approved payroll, by bank or in cash. */
    payrollRunId: uuid('payroll_run_id').references((): AnyPgColumn => payrollRuns.id),
    payMethod: text('pay_method').$type<PayMethod>(),
    /** Hands an advance over to an employee. */
    advanceId: uuid('advance_id').references((): AnyPgColumn => employeeAdvances.id),
    preparedBy: uuid('prepared_by')
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    unique('finance_payments_company_key').on(t.id, t.companyId),
    unique('finance_payments_number_uq').on(t.companyId, t.number),
    foreignKey({ name: 'finance_payments_account_fk', columns: [t.moneyAccountId, t.companyId, t.moneyAccountIsLeaf], foreignColumns: [financeAccounts.id, financeAccounts.companyId, financeAccounts.isLeaf] }),
    index('finance_payments_page_idx').on(t.companyId, t.number.desc().nullsLast()),
    index('finance_payments_status_idx').on(t.companyId, t.status, t.number.desc().nullsLast()),
    index('finance_payments_account_idx').on(t.moneyAccountId),
    index('finance_payments_team_idx').on(t.companyId, t.teamUserId).where(sql`${t.teamUserId} is not null`),
    check('finance_payments_team', sql`${t.teamUserId} is null or (${t.kind} = 'PAYMENT' and ${t.supplierId} is null and ${t.settleBy} is null)`),
    index('finance_payments_supplier_idx').on(t.supplierId).where(sql`${t.supplierId} is not null`),
    uniqueIndex('finance_payments_reversal_uq').on(t.reversesEntryId).where(sql`${t.status} in ('PENDING', 'APPROVED')`),
    uniqueIndex('finance_payments_pass_uq').on(t.passChequeId).where(sql`${t.status} in ('PENDING', 'APPROVED')`),
    uniqueIndex('finance_payments_cheque_uq').on(t.chequeBankId, t.chequeNumber).where(sql`${t.status} in ('PENDING', 'APPROVED')`),
    uniqueIndex('finance_payments_regular_uq').on(t.regularId, t.regularDue).where(sql`${t.status} <> 'CANCELLED'`),
    uniqueIndex('finance_payments_advance_uq').on(t.advanceId).where(sql`${t.status} <> 'CANCELLED'`),
    index('finance_payments_payroll_idx').on(t.payrollRunId).where(sql`${t.payrollRunId} is not null`),
    check('finance_payments_payroll', sql`(${t.payrollRunId} is null) = (${t.payMethod} is null)`),
    check('finance_payments_regular', sql`(${t.regularId} is null) = (${t.regularDue} is null)`),
    check('finance_payments_cheque', sql`(${t.chequeNumber} is null) = (${t.chequeBankId} is null) and (${t.chequeNumber} is null or ${t.passChequeId} is null)`),
    check('finance_payments_held', sql`${t.heldKind} is null or ${t.supplierId} is not null`),
    check('finance_payments_leaf', sql`${t.moneyAccountIsLeaf}`),
    check('finance_payments_amount', sql`${t.amount} > 0`),
    check('finance_payments_kind', sql`(${t.kind} = 'PAYMENT') = (${t.moneyAccountId} is not null) and (${t.kind} = 'REVERSAL') = (${t.reversesEntryId} is not null)`),
  ],
);

export const chequeDirectionEnum = pgEnum('cheque_direction', CHEQUE_DIRECTIONS);
export const chequeStatusEnum = pgEnum('cheque_status', CHEQUE_STATUSES);

/** Cheques received and given. Only a posted entry moves one: see 0022_cheque_rules.sql. */
export const financeCheques = pgTable(
  'finance_cheques',
  {
    id: id(),
    companyId: companyId(),
    direction: chequeDirectionEnum('direction').notNull(),
    status: chequeStatusEnum('status').notNull().default('NEW'),
    number: text('number').notNull(),
    bank: text('bank').notNull(),
    party: text('party').notNull(),
    amount: bigint('amount', { mode: 'number' }).notNull(),
    dueDate: date('due_date', { mode: 'string' }).notNull(),
    /** The Cheques received or Cheques given account it sits in while it waits. */
    holdAccountId: uuid('hold_account_id')
      .notNull()
      .references(() => financeAccounts.id),
    /** What a received cheque settles, or what an opening one Nova gave owes again if it bounces. */
    fromAccountId: uuid('from_account_id').references(() => financeAccounts.id),
    /** OUT: the account it draws on. IN: the account it was cleared into. */
    bankAccountId: uuid('bank_account_id').references(() => financeAccounts.id),
    /** Already held when the books started, so it has no entry of its own. */
    opening: boolean('opening').notNull().default(false),
    /** The approved payment that gave it, or passed it on. */
    paymentId: uuid('payment_id').references(() => financePayments.id),
    lastEntryId: uuid('last_entry_id').references((): AnyPgColumn => financeEntries.id),
    since: date('since', { mode: 'string' }).notNull(),
    remindAt: timestamp('remind_at', { withTimezone: true }),
    remindReason: text('remind_reason'),
    lastSentAt: timestamp('last_sent_at', { withTimezone: true }),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    index('finance_cheques_page_idx').on(t.companyId, t.status, t.dueDate, t.id),
    uniqueIndex('finance_cheques_out_uq').on(t.bankAccountId, t.number).where(sql`${t.direction} = 'OUT' and ${t.status} <> 'CANCELLED'`),
    uniqueIndex('finance_cheques_in_uq').on(t.companyId, t.number, sql`lower(${t.bank})`, sql`lower(${t.party})`).where(sql`${t.direction} = 'IN' and ${t.status} <> 'CANCELLED'`),
    check('finance_cheques_amount', sql`${t.amount} > 0`),
    check('finance_cheques_sides', sql`(${t.direction} = 'IN' and ${t.fromAccountId} is not null) or (${t.direction} = 'OUT' and ${t.bankAccountId} is not null and (${t.fromAccountId} is not null) = ${t.opening})`),
  ],
);

/** Staff cash someone holds. Kept by the entries that hand it over and settle it: see 0027_staff_cash_rules.sql. */
export const financeStaffCash = pgTable(
  'finance_staff_cash',
  {
    paymentId: uuid('payment_id').primaryKey(),
    companyId: companyId(),
    amount: bigint('amount', { mode: 'number' }).notNull(),
    left: bigint('left_over', { mode: 'number' }).notNull(),
    settleBy: date('settle_by', { mode: 'string' }).notNull(),
    remindAt: timestamp('remind_at', { withTimezone: true }),
    remindReason: text('remind_reason'),
    lastSentAt: timestamp('last_sent_at', { withTimezone: true }),
  },
  (t) => [
    foreignKey({ name: 'finance_staff_cash_payment_fk', columns: [t.paymentId, t.companyId], foreignColumns: [financePayments.id, financePayments.companyId] }),
    index('finance_staff_cash_open_idx').on(t.companyId, t.settleBy).where(sql`${t.left} > 0`),
    check('finance_staff_cash_left', sql`${t.left} between 0 and ${t.amount}`),
  ],
);

/** What the company pays again and again. Each turn becomes a payment of its own. */
export const financeRegulars = pgTable(
  'finance_regulars',
  {
    id: id(),
    companyId: companyId(),
    payee: text('payee').notNull(),
    memo: text('memo').notNull(),
    moneyAccountId: uuid('money_account_id').notNull(),
    accountIsLeaf: boolean('account_is_leaf').notNull().default(true),
    everyMonths: integer('every_months').$type<RegularEvery>().notNull(),
    nextDue: date('next_due', { mode: 'string' }).notNull(),
    /** Kept apart from nextDue, so the 31st comes back after February. */
    dayOfMonth: integer('day_of_month').notNull(),
    active: boolean('active').notNull().default(true),
    lastSentAt: timestamp('last_sent_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    unique('finance_regulars_company_key').on(t.id, t.companyId),
    foreignKey({ name: 'finance_regulars_account_fk', columns: [t.moneyAccountId, t.companyId, t.accountIsLeaf], foreignColumns: [financeAccounts.id, financeAccounts.companyId, financeAccounts.isLeaf] }),
    index('finance_regulars_due_idx').on(t.companyId, t.nextDue),
    check('finance_regulars_leaf', sql`${t.accountIsLeaf}`),
    check('finance_regulars_every', sql`${t.everyMonths} in (1, 2, 3, 6, 12)`),
    check('finance_regulars_day', sql`${t.dayOfMonth} between 1 and 31`),
  ],
);

export const financeRegularLines = pgTable(
  'finance_regular_lines',
  {
    id: id(),
    companyId: companyId(),
    regularId: uuid('regular_id').notNull(),
    accountId: uuid('account_id').notNull(),
    accountIsLeaf: boolean('account_is_leaf').notNull().default(true),
    position: integer('position').notNull(),
    amount: bigint('amount', { mode: 'number' }).notNull(),
    memo: text('memo'),
  },
  (t) => [
    foreignKey({ name: 'finance_regular_lines_regular_fk', columns: [t.regularId, t.companyId], foreignColumns: [financeRegulars.id, financeRegulars.companyId] }),
    foreignKey({ name: 'finance_regular_lines_account_fk', columns: [t.accountId, t.companyId, t.accountIsLeaf], foreignColumns: [financeAccounts.id, financeAccounts.companyId, financeAccounts.isLeaf] }),
    index('finance_regular_lines_regular_idx').on(t.regularId, t.position),
    index('finance_regular_lines_account_idx').on(t.accountId),
    check('finance_regular_lines_leaf', sql`${t.accountIsLeaf}`),
    check('finance_regular_lines_amount', sql`${t.amount} > 0`),
  ],
);

export const financeSuppliers = pgTable(
  'finance_suppliers',
  {
    id: id(),
    companyId: companyId(),
    name: text('name').notNull(),
    /** supplierKey(name). */
    nameKey: text('name_key').notNull(),
    taxNumber: text('tax_number'),
    phone: text('phone'),
    active: boolean('active').notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [
    unique('finance_suppliers_company_key').on(t.id, t.companyId),
    unique('finance_suppliers_name_uq').on(t.companyId, t.nameKey),
    unique('finance_suppliers_tax_uq').on(t.companyId, t.taxNumber),
  ],
);

export const invoiceStatusEnum = pgEnum('invoice_status', INVOICE_STATUSES);

/** Invoices from suppliers. The facts never change, and the status follows the entry: see 0025_supplier_rules.sql. */
export const financeInvoices = pgTable(
  'finance_invoices',
  {
    id: id(),
    companyId: companyId(),
    number: integer('number').notNull(),
    supplierId: uuid('supplier_id').notNull(),
    supplierNumber: text('supplier_number').notNull(),
    /** invoiceKey(supplierNumber), and the looser invoiceLike of it. */
    numberKey: text('number_key').notNull(),
    numberLike: text('number_like').notNull(),
    status: invoiceStatusEnum('status').notNull().default('NEW'),
    date: date('date', { mode: 'string' }).notNull(),
    dueDate: date('due_date', { mode: 'string' }).notNull(),
    memo: text('memo').notNull(),
    amount: bigint('amount', { mode: 'number' }).notNull(),
    /** The Tax Authority's ID of an e-invoice, in capitals. */
    taxId: text('tax_id'),
    /** Owed from before the books started, so it has no entry of its own. */
    opening: boolean('opening').notNull().default(false),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({ name: 'finance_invoices_supplier_fk', columns: [t.supplierId, t.companyId], foreignColumns: [financeSuppliers.id, financeSuppliers.companyId] }),
    unique('finance_invoices_company_key').on(t.id, t.companyId),
    unique('finance_invoices_number_uq').on(t.companyId, t.number),
    uniqueIndex('finance_invoices_supplier_uq').on(t.supplierId, t.numberKey).where(sql`${t.status} <> 'VOID'`),
    uniqueIndex('finance_invoices_tax_uq').on(t.companyId, t.taxId).where(sql`${t.status} <> 'VOID'`),
    index('finance_invoices_like_idx').on(t.supplierId, t.numberLike),
    index('finance_invoices_due_idx').on(t.companyId, t.status, t.dueDate),
    check('finance_invoices_amount', sql`${t.amount} > 0`),
    check('finance_invoices_key', sql`${t.numberKey} <> ''`),
  ],
);

export const financeInvoiceLines = pgTable(
  'finance_invoice_lines',
  {
    invoiceId: uuid('invoice_id').notNull(),
    companyId: companyId(),
    position: integer('position').notNull(),
    accountId: uuid('account_id').notNull(),
    accountIsLeaf: boolean('account_is_leaf').notNull().default(true),
    amount: bigint('amount', { mode: 'number' }).notNull(),
    memo: text('memo'),
  },
  (t) => [
    primaryKey({ columns: [t.invoiceId, t.position] }),
    foreignKey({ name: 'finance_invoice_lines_invoice_fk', columns: [t.invoiceId, t.companyId], foreignColumns: [financeInvoices.id, financeInvoices.companyId] }),
    foreignKey({ name: 'finance_invoice_lines_account_fk', columns: [t.accountId, t.companyId, t.accountIsLeaf], foreignColumns: [financeAccounts.id, financeAccounts.companyId, financeAccounts.isLeaf] }),
    index('finance_invoice_lines_account_idx').on(t.accountId),
    check('finance_invoice_lines_leaf', sql`${t.accountIsLeaf}`),
    check('finance_invoice_lines_amount', sql`${t.amount} > 0`),
  ],
);

/** How much of a payment goes to which invoice. Counts while the payment stands: finance_payment_live(). */
export const financeSettlements = pgTable(
  'finance_settlements',
  {
    paymentId: uuid('payment_id').notNull(),
    invoiceId: uuid('invoice_id').notNull(),
    companyId: companyId(),
    amount: bigint('amount', { mode: 'number' }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.paymentId, t.invoiceId] }),
    foreignKey({ name: 'finance_settlements_payment_fk', columns: [t.paymentId, t.companyId], foreignColumns: [financePayments.id, financePayments.companyId] }),
    foreignKey({ name: 'finance_settlements_invoice_fk', columns: [t.invoiceId, t.companyId], foreignColumns: [financeInvoices.id, financeInvoices.companyId] }),
    index('finance_settlements_invoice_idx').on(t.invoiceId),
    check('finance_settlements_amount', sql`${t.amount} > 0`),
  ],
);

/** The bank's balance at the end of a month, or the cash counted in a box, and whether checking it is finished. */
export const financeStatements = pgTable(
  'finance_statements',
  {
    companyId: companyId(),
    accountId: uuid('account_id')
      .notNull()
      .references(() => financeAccounts.id),
    /** The 1st of the month. */
    month: date('month', { mode: 'string' }).notNull(),
    closing: bigint('closing', { mode: 'number' }).notNull(),
    doneBy: uuid('done_by').references(() => users.id),
    doneAt: timestamp('done_at', { withTimezone: true }),
  },
  (t) => [primaryKey({ columns: [t.accountId, t.month] }), index('finance_statements_company_idx').on(t.companyId, t.month)],
);

/** Bank lines and book lines that are the same money. Both sides add up to the same amount. */
export const financeMatches = pgTable(
  'finance_matches',
  {
    id: id(),
    companyId: companyId(),
    accountId: uuid('account_id')
      .notNull()
      .references(() => financeAccounts.id),
    /** The latest date in it. Until then the two sides still differ. */
    settledOn: date('settled_on', { mode: 'string' }).notNull(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [index('finance_matches_account_idx').on(t.accountId, t.settledOn)],
);

/** One line of a bank statement: money in is positive. */
export const financeBankLines = pgTable(
  'finance_bank_lines',
  {
    id: id(),
    companyId: companyId(),
    accountId: uuid('account_id')
      .notNull()
      .references(() => financeAccounts.id),
    date: date('date', { mode: 'string' }).notNull(),
    description: text('description').notNull(),
    amount: bigint('amount', { mode: 'number' }).notNull(),
    matchId: uuid('match_id').references(() => financeMatches.id, { onDelete: 'set null' }),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [index('finance_bank_lines_account_idx').on(t.accountId, t.date), index('finance_bank_lines_match_idx').on(t.matchId), check('finance_bank_lines_amount', sql`${t.amount} <> 0`)],
);

/** The book lines in a match. A line can be in one only. */
export const financeMatchedLines = pgTable(
  'finance_matched_lines',
  {
    lineId: uuid('line_id')
      .primaryKey()
      .references(() => financeLines.id),
    matchId: uuid('match_id')
      .notNull()
      .references(() => financeMatches.id, { onDelete: 'cascade' }),
  },
  (t) => [index('finance_matched_lines_match_idx').on(t.matchId)],
);

/** What a payment is for. A reversal has none: its lines are its entry's. */
export const financePaymentLines = pgTable(
  'finance_payment_lines',
  {
    id: id(),
    companyId: companyId(),
    paymentId: uuid('payment_id').notNull(),
    accountId: uuid('account_id').notNull(),
    accountIsLeaf: boolean('account_is_leaf').notNull().default(true),
    position: integer('position').notNull(),
    amount: bigint('amount', { mode: 'number' }).notNull(),
    memo: text('memo'),
  },
  (t) => [
    foreignKey({ name: 'finance_payment_lines_payment_fk', columns: [t.paymentId, t.companyId], foreignColumns: [financePayments.id, financePayments.companyId] }),
    foreignKey({ name: 'finance_payment_lines_account_fk', columns: [t.accountId, t.companyId, t.accountIsLeaf], foreignColumns: [financeAccounts.id, financeAccounts.companyId, financeAccounts.isLeaf] }),
    index('finance_payment_lines_payment_idx').on(t.paymentId, t.position),
    index('finance_payment_lines_account_idx').on(t.accountId),
    check('finance_payment_lines_leaf', sql`${t.accountIsLeaf}`),
    check('finance_payment_lines_amount', sql`${t.amount} <> 0`),
  ],
);

/** Every decision on a payment, with a copy of what was decided on. Append-only. */
export const financeApprovals = pgTable(
  'finance_approvals',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    companyId: companyId(),
    paymentId: uuid('payment_id')
      .notNull()
      .references(() => financePayments.id),
    version: integer('version').notNull(),
    decision: text('decision').$type<'APPROVED' | 'REJECTED'>().notNull(),
    reason: text('reason'),
    decidedBy: uuid('decided_by')
      .notNull()
      .references(() => users.id),
    /** Set when a stand-in decided: the approver they stood in for. */
    standingInFor: uuid('standing_in_for').references(() => users.id),
    snapshot: jsonb('snapshot').notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('finance_approvals_payment_idx').on(t.paymentId, t.id.desc().nullsLast()), check('finance_approvals_decision', sql`${t.decision} in ('APPROVED', 'REJECTED')`)],
);

/** The approver's right given to someone else for set dates. It starts and ends by itself. */
export const financeHandovers = pgTable(
  'finance_handovers',
  {
    id: id(),
    companyId: companyId(),
    fromUserId: uuid('from_user_id')
      .notNull()
      .references(() => users.id),
    toUserId: uuid('to_user_id')
      .notNull()
      .references(() => users.id),
    startDate: date('start_date', { mode: 'string' }).notNull(),
    endDate: date('end_date', { mode: 'string' }).notNull(),
    createdAt: createdAt(),
    /** Ended early. */
    endedAt: timestamp('ended_at', { withTimezone: true }),
  },
  (t) => [index('finance_handovers_company_idx').on(t.companyId, t.endDate), check('finance_handovers_dates', sql`${t.startDate} <= ${t.endDate}`)],
);

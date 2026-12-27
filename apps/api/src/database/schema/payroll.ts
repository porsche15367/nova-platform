// Payroll.
import { sql } from 'drizzle-orm';
import { bigint, boolean, check, date, foreignKey, index, integer, jsonb, pgTable, primaryKey, text, timestamp, unique, uniqueIndex, uuid, type AnyPgColumn } from 'drizzle-orm/pg-core';
import { type AdvanceStatus, type ExtraKind, type PayLine, type PayMethod, type PayrollSettings, type PayrollStatus, type SlipTime } from '@nova/shared';
import { companies, companyId, createdAt, id } from './base';
import { commissionShares } from './commissions';
import { financeAccounts, financeEntries } from './finance-books';
import { employees } from './hr';
import { users } from './org';

// ---------- Payroll ----------

/** How the company pays its salaries. Payroll is on once this is saved. */
export const payrollSettings = pgTable('payroll_settings', {
  companyId: uuid('company_id')
    .primaryKey()
    .references(() => companies.id),
  /** YYYY-MM */
  firstMonth: text('first_month').notNull(),
  payDay: integer('pay_day').notNull(),
  bankAccountId: uuid('bank_account_id').references((): AnyPgColumn => financeAccounts.id),
  cashAccountId: uuid('cash_account_id').references((): AnyPgColumn => financeAccounts.id),
  freeMinutes: integer('free_minutes'),
  tax: boolean('tax').notNull(),
  insurance: boolean('insurance').notNull(),
  /** The company's own insurance figures, when they are not the ones Nova knows. */
  law: jsonb('law').$type<PayrollSettings['law']>(),
  /** The last month HR was reminded about. */
  remindedFor: text('reminded_for'),
  updatedBy: uuid('updated_by')
    .notNull()
    .references(() => users.id),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** A month's salaries. A draft holds only what HR added; its payslips are written when it goes to the CEO. */
export const payrollRuns = pgTable(
  'payroll_runs',
  {
    id: id(),
    companyId: companyId(),
    month: text('month').notNull(),
    status: text('status').$type<PayrollStatus>().notNull().default('DRAFT'),
    /** The days whose attendance it counts. Set when it is sent. */
    fromDay: date('from_day'),
    throughDay: date('through_day'),
    preparedBy: uuid('prepared_by').references(() => users.id),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    decidedBy: uuid('decided_by').references(() => users.id),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    note: text('note'),
    /** The entry that books it, once approved. */
    entryId: uuid('entry_id').references((): AnyPgColumn => financeEntries.id),
    createdAt: createdAt(),
  },
  (t) => [
    unique('payroll_runs_month_uq').on(t.companyId, t.month),
    check('payroll_runs_ck', sql`${t.month} ~ '^[0-9]{4}-(0[1-9]|1[0-2])$' and (${t.status} = 'DRAFT') = (${t.sentAt} is null) and (${t.status} = 'APPROVED') = (${t.entryId} is not null)`),
  ],
);

/** What HR added to someone's month by hand. */
export const payrollExtras = pgTable(
  'payroll_extras',
  {
    id: id(),
    companyId: companyId(),
    runId: uuid('run_id')
      .notNull()
      .references(() => payrollRuns.id),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => employees.id),
    kind: text('kind').$type<ExtraKind>().notNull(),
    amount: bigint('amount', { mode: 'number' }).notNull(),
    reason: text('reason').notNull(),
    addedBy: uuid('added_by')
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [index('payroll_extras_idx').on(t.runId), check('payroll_extras_amount_ck', sql`${t.amount} > 0`)],
);

/** One person's pay for a month, as it was sent to the CEO. It never changes after that: a mistake is corrected in the next month. */
export const payrollSlips = pgTable(
  'payroll_slips',
  {
    id: id(),
    companyId: companyId(),
    runId: uuid('run_id')
      .notNull()
      .references(() => payrollRuns.id),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => employees.id),
    lines: jsonb('lines').$type<PayLine[]>().notNull(),
    /** What its days and the salary behind them were, to work the same days out again if they are corrected later. */
    time: jsonb('time').$type<SlipTime>().notNull(),
    gross: bigint('gross', { mode: 'number' }).notNull(),
    /** Gross without the employee's insurance, which the salary tax is counted on. */
    taxable: bigint('taxable', { mode: 'number' }).notNull(),
    tax: bigint('tax', { mode: 'number' }).notNull(),
    net: bigint('net', { mode: 'number' }).notNull(),
    companyInsurance: bigint('company_insurance', { mode: 'number' }).notNull(),
    method: text('method').$type<PayMethod>().notNull(),
    bankName: text('bank_name'),
    bankAccount: text('bank_account'),
    /** The person was told it was paid. */
    toldAt: timestamp('told_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [unique('payroll_slips_uq').on(t.runId, t.employeeId), index('payroll_slips_employee_idx').on(t.employeeId), check('payroll_slips_net_ck', sql`${t.net} >= 0`)],
);

/** Money lent to someone against their salary. HR agrees, an approved payment hands it over, and salaries pay it back. */
export const employeeAdvances = pgTable(
  'employee_advances',
  {
    id: id(),
    companyId: companyId(),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => employees.id),
    amount: bigint('amount', { mode: 'number' }).notNull(),
    months: integer('months').notNull(),
    reason: text('reason').notNull(),
    status: text('status').$type<AdvanceStatus>().notNull().default('ASKED'),
    askedBy: uuid('asked_by')
      .notNull()
      .references(() => users.id),
    decidedBy: uuid('decided_by').references(() => users.id),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    note: text('note'),
    createdAt: createdAt(),
  },
  (t) => [
    index('employee_advances_idx').on(t.companyId, t.createdAt.desc()),
    uniqueIndex('employee_advances_asked_uq').on(t.employeeId).where(sql`${t.status} = 'ASKED'`),
    check('employee_advances_ck', sql`${t.amount} > 0 and ${t.months} between 1 and 24`),
  ],
);

/** What a month's salary pays back of an advance. */
export const advanceRepayments = pgTable(
  'advance_repayments',
  {
    advanceId: uuid('advance_id')
      .notNull()
      .references(() => employeeAdvances.id),
    runId: uuid('run_id')
      .notNull()
      .references(() => payrollRuns.id),
    amount: bigint('amount', { mode: 'number' }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.advanceId, t.runId] }), index('advance_repayments_run_idx').on(t.runId), check('advance_repayments_amount_ck', sql`${t.amount} > 0`)],
);

/** Commission of the sales team that the CEO approved. It is paid with the salary of the month after. */
export const commissionApprovals = pgTable(
  'commission_approvals',
  {
    id: id(),
    companyId: companyId(),
    entryId: uuid('entry_id').notNull(),
    userId: uuid('user_id').notNull(),
    amount: bigint('amount', { mode: 'number' }).notNull(),
    approvedBy: uuid('approved_by')
      .notNull()
      .references(() => users.id),
    approvedOn: date('approved_on', { mode: 'string' }).notNull(),
    /** The payroll that pays it, from the moment that is sent. */
    runId: uuid('run_id').references(() => payrollRuns.id),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({ name: 'commission_approvals_share_fk', columns: [t.entryId, t.userId], foreignColumns: [commissionShares.entryId, commissionShares.userId] }),
    index('commission_approvals_share_idx').on(t.entryId, t.userId),
    index('commission_approvals_company_idx').on(t.companyId, t.runId),
    check('commission_approvals_amount_ck', sql`${t.amount} > 0`),
  ],
);

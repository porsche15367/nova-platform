// Commissions.
import { sql } from 'drizzle-orm';
import { bigint, boolean, check, date, foreignKey, index, integer, jsonb, pgEnum, pgTable, primaryKey, text, timestamp, unique, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { type TermPart, type ShareRole, type TaxKind } from '@nova/shared';
import { companyId, createdAt, id, roleEnum } from './base';
import { deals } from './deals';
import { financeEntries } from './finance-books';
import { financeCheques, financePayments } from './finance-payments';
import { developers, projects } from './inventory';
import { users } from './org';

// ---------- Commissions ----------

/** What a developer agreed to pay Nova, for all their projects or for one. A change affects new deals only. */
export const commissionTerms = pgTable(
  'commission_terms',
  {
    id: id(),
    companyId: companyId(),
    developerId: uuid('developer_id')
      .notNull()
      .references(() => developers.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id').references(() => projects.id, { onDelete: 'cascade' }),
    /** Hundredths of a percent of the price. */
    rate: integer('rate').notNull(),
    parts: jsonb('parts').$type<TermPart[]>().notNull(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('commission_terms_uq').on(t.developerId, t.projectId).nullsNotDistinct(),
    index('commission_terms_company_idx').on(t.companyId),
    check('commission_terms_rate', sql`${t.rate} between 1 and 10000`),
  ],
);

/** The parts of a done deal's commission, copied from the terms or set by the accountant. The rules are in 0031_commission_rules.sql. */
export const commissionParts = pgTable(
  'commission_parts',
  {
    id: id(),
    companyId: companyId(),
    dealId: uuid('deal_id')
      .notNull()
      .references(() => deals.id),
    position: integer('position').notNull(),
    clientPercent: integer('client_percent').notNull(),
    /** Piasters. */
    amount: bigint('amount', { mode: 'number' }).notNull(),
    days: integer('days').notNull(),
    /** The VAT the developer owes on top. Set by its own entry, so it can be recorded on another day than the commission. */
    vat: bigint('vat', { mode: 'number' }).notNull().default(0),
    /** Set by its entry, or by hand for one from before the books started. */
    earnedOn: date('earned_on', { mode: 'string' }),
    dueDate: date('due_date', { mode: 'string' }),
    opening: boolean('opening').notNull().default(false),
    /** What the developer had paid of it before the books started. */
    paidBefore: bigint('paid_before', { mode: 'number' }).notNull().default(0),
    /** Replaced by other parts. It stays because an undone entry may still point at it. */
    dropped: boolean('dropped').notNull().default(false),
  },
  (t) => [
    uniqueIndex('commission_parts_position_uq').on(t.dealId, t.position).where(sql`not ${t.dropped}`),
    index('commission_parts_company_idx').on(t.companyId, t.dueDate),
    check('commission_parts_percent', sql`${t.clientPercent} between 0 and 10000`),
    check('commission_parts_amount', sql`${t.amount} > 0 and ${t.paidBefore} between 0 and ${t.amount}`),
    check('commission_parts_days', sql`${t.days} between 0 and 730`),
    check('commission_parts_earned', sql`(${t.earnedOn} is null) = (${t.dueDate} is null) and (not ${t.opening} or ${t.earnedOn} is not null) and (${t.opening} or ${t.paidBefore} = 0) and not (${t.dropped} and ${t.earnedOn} is not null)`),
  ],
);

export const rateStatusEnum = pgEnum('commission_rate_status', ['PENDING', 'APPROVED', 'REJECTED', 'REPLACED']);

/**
 * Every change of a share percentage, kept for good: a role's default, a person's own, or a person's on one deal. The latest
 * approved one that had started when the deal closed is in force, so a later change never touches an older deal.
 */
export const commissionRates = pgTable(
  'commission_rates',
  {
    id: id(),
    companyId: companyId(),
    role: roleEnum('role').$type<ShareRole>(),
    userId: uuid('user_id').references(() => users.id),
    dealId: uuid('deal_id').references(() => deals.id),
    /** Hundredths of a percent. Null goes back to the percentage behind it. */
    percent: integer('percent'),
    was: integer('was'),
    startsOn: date('starts_on', { mode: 'string' }),
    reason: text('reason').notNull(),
    status: rateStatusEnum('status').notNull(),
    proposedBy: uuid('proposed_by')
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
    decidedBy: uuid('decided_by').references(() => users.id),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
  },
  (t) => [
    index('commission_rates_company_idx').on(t.companyId, t.status),
    check('commission_rates_target', sql`(${t.role} is null) <> (${t.userId} is null) and (${t.dealId} is null or ${t.userId} is not null) and (${t.dealId} is null) = (${t.startsOn} is not null)`),
    check('commission_rates_percent', sql`case when ${t.percent} is null then ${t.userId} is not null else ${t.percent} between 0 and 10000 end`),
    check('commission_rates_decided', sql`(${t.status} in ('APPROVED', 'REJECTED')) = (${t.decidedAt} is not null) and (${t.decidedAt} is null) = (${t.decidedBy} is null)`),
  ],
);

/** Tax rates by the day they start. A correction is a new row, and the latest one for a day counts. */
export const taxRates = pgTable(
  'tax_rates',
  {
    id: id(),
    companyId: companyId(),
    kind: text('kind').$type<TaxKind>().notNull(),
    percent: integer('percent').notNull(),
    startsOn: date('starts_on', { mode: 'string' }).notNull(),
    reason: text('reason').notNull(),
    setBy: uuid('set_by')
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [index('tax_rates_idx').on(t.companyId, t.kind, t.startsOn), check('tax_rates_percent', sql`${t.percent} between 0 and 10000`)],
);

/** Who sold a done deal and who was above them then, so a later move between teams doesn't change who shares it. */
export const dealTeam = pgTable(
  'deal_team',
  {
    dealId: uuid('deal_id')
      .notNull()
      .references(() => deals.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    companyId: companyId(),
    role: roleEnum('role').$type<ShareRole>().notNull(),
  },
  (t) => [primaryKey({ columns: [t.dealId, t.userId] }), uniqueIndex('deal_team_role_uq').on(t.dealId, t.role)],
);

/** What each person earned of one part, as it went in the books. It counts while its entry stands. */
export const commissionShares = pgTable(
  'commission_shares',
  {
    entryId: uuid('entry_id')
      .notNull()
      .references(() => financeEntries.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    companyId: companyId(),
    partId: uuid('part_id')
      .notNull()
      .references(() => commissionParts.id),
    role: roleEnum('role').$type<ShareRole>().notNull(),
    percent: integer('percent').notNull(),
    /** The usual percentage of their role at the time, when theirs differed. */
    usual: integer('usual'),
    amount: bigint('amount', { mode: 'number' }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.entryId, t.userId] }), index('commission_shares_part_idx').on(t.partId), index('commission_shares_user_idx').on(t.companyId, t.userId), check('commission_shares_amount', sql`${t.amount} > 0 and ${t.percent} between 1 and 10000`)],
);

/** Which shares of commission a payment to the team pays, and how much of each. */
export const teamPayouts = pgTable(
  'team_payouts',
  {
    paymentId: uuid('payment_id').notNull(),
    entryId: uuid('entry_id').notNull(),
    userId: uuid('user_id').notNull(),
    companyId: companyId(),
    amount: bigint('amount', { mode: 'number' }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.paymentId, t.entryId] }),
    foreignKey({ name: 'team_payouts_payment_fk', columns: [t.paymentId, t.companyId], foreignColumns: [financePayments.id, financePayments.companyId] }),
    foreignKey({ name: 'team_payouts_share_fk', columns: [t.entryId, t.userId], foreignColumns: [commissionShares.entryId, commissionShares.userId] }),
    index('team_payouts_share_idx').on(t.entryId, t.userId),
    check('team_payouts_amount', sql`${t.amount} > 0`),
  ],
);

/** When the accountant was last asked about a part, and when they want to be asked again. That counts only for the due day it was set on. */
export const commissionReminders = pgTable('commission_reminders', {
  partId: uuid('part_id')
    .primaryKey()
    .references(() => commissionParts.id, { onDelete: 'cascade' }),
  companyId: companyId(),
  remindAt: timestamp('remind_at', { withTimezone: true }),
  remindDue: date('remind_due', { mode: 'string' }),
  remindReason: text('remind_reason'),
  lastSentAt: timestamp('last_sent_at', { withTimezone: true }),
});

/** Money, a cheque or tax held back that a developer paid commission with. It counts while its entry stands and its cheque has not bounced. */
export const commissionReceipts = pgTable(
  'commission_receipts',
  {
    id: id(),
    companyId: companyId(),
    entryId: uuid('entry_id').references(() => financeEntries.id),
    chequeId: uuid('cheque_id').references(() => financeCheques.id),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('commission_receipts_entry_uq').on(t.entryId),
    uniqueIndex('commission_receipts_cheque_uq').on(t.chequeId),
    check('commission_receipts_one', sql`num_nonnulls(${t.entryId}, ${t.chequeId}) = 1`),
  ],
);

export const commissionReceiptParts = pgTable(
  'commission_receipt_parts',
  {
    receiptId: uuid('receipt_id')
      .notNull()
      .references(() => commissionReceipts.id),
    partId: uuid('part_id')
      .notNull()
      .references(() => commissionParts.id),
    amount: bigint('amount', { mode: 'number' }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.receiptId, t.partId] }), index('commission_receipt_parts_part_idx').on(t.partId), check('commission_receipt_parts_amount', sql`${t.amount} > 0`)],
);

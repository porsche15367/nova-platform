// Deals, payment plans and their files.
import { sql } from 'drizzle-orm';
import { bigint, boolean, date, index, integer, jsonb, pgTable, primaryKey, text, timestamp, unique, uniqueIndex, uuid, type AnyPgColumn } from 'drizzle-orm/pg-core';
import { type PlanStep } from '@nova/shared';
import { companyId, createdAt, dealKindEnum, financeStatusEnum, id, planStatusEnum } from './base';
import { projects, properties } from './inventory';
import { clients, leads } from './leads';
import { orgUnits, users } from './org';

// ---------- Deals ----------

export const deals = pgTable(
  'deals',
  {
    id: id(),
    companyId: companyId(),
    leadId: uuid('lead_id')
      .notNull()
      .references(() => leads.id),
    clientId: uuid('client_id')
      .notNull()
      .references(() => clients.id),
    salesmanId: uuid('salesman_id')
      .notNull()
      .references(() => users.id),
    teamId: uuid('team_id').references(() => orgUnits.id),
    salesUnitId: uuid('sales_unit_id').references(() => orgUnits.id),
    kind: dealKindEnum('kind').notNull(),
    /** The Inventory unit this deal is for. Reserving it marks it Reserved, a done deal marks it Sold. */
    propertyId: uuid('property_id').references((): AnyPgColumn => properties.id),
    unit: text('unit').notNull(),
    project: text('project'),
    developer: text('developer'),
    /** Whole Egyptian pounds. */
    value: bigint('value', { mode: 'number' }).notNull(),
    financeStatus: financeStatusEnum('finance_status').notNull().default('SENT_TO_FINANCE'),
    /** Where the payment plan stands. A deal is never held up by a missing plan. */
    planStatus: planStatusEnum('plan_status').notNull().default('MISSING'),
    /** What the salesman or the accountant wrote for Operations about the plan. */
    planNote: text('plan_note'),
    /** The unit's list price when the deal was made, to show how far the value is from it. */
    listPrice: bigint('list_price', { mode: 'number' }),
    /** A reservation's last day. Nothing is cancelled when it passes; people are told. */
    expiresOn: date('expires_on'),
    /** The last day we already warned about, and the one we said was over. Another last day makes both due again. */
    expiryWarnedOn: date('expiry_warned_on'),
    expiryToldOn: date('expiry_told_on'),
    createdAt: createdAt(),
  },
  (t) => [
    index('deals_company_idx').on(t.companyId, t.createdAt),
    index('deals_property_idx').on(t.propertyId),
    index('deals_page_idx').on(t.companyId, t.createdAt.desc(), t.id.desc()),
    index('deals_plan_idx').on(t.companyId, t.planStatus, t.createdAt.desc(), t.id.desc()),
    index('deals_lead_idx').on(t.leadId),
    index('deals_expiry_idx').on(t.expiresOn).where(sql`${t.kind} = 'RESERVATION' and ${t.expiresOn} is not null`),
  ],
);

/** A payment plan Operations set up for a project. It is turned off, never deleted, and a change affects new deals only. */
export const projectPaymentPlans = pgTable(
  'project_payment_plans',
  {
    id: id(),
    companyId: companyId(),
    projectId: uuid('project_id')
      .notNull()
      .references((): AnyPgColumn => projects.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    active: boolean('active').notNull().default(true),
    steps: jsonb('steps').$type<PlanStep[]>().notNull(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow().$defaultFn(() => new Date()),
  },
  (t) => [uniqueIndex('project_payment_plans_name_uq').on(t.projectId, sql`lower(${t.name})`)],
);

/** One version of a deal's own plan. The highest version is in force; the older ones stay as history. */
export const dealPaymentPlans = pgTable(
  'deal_payment_plans',
  {
    id: id(),
    companyId: companyId(),
    dealId: uuid('deal_id')
      .notNull()
      .references(() => deals.id, { onDelete: 'cascade' }),
    version: integer('version').notNull(),
    /** The project plan it was copied from, if any. */
    sourcePlanId: uuid('source_plan_id').references(() => projectPaymentPlans.id, { onDelete: 'set null' }),
    name: text('name').notNull(),
    contractDate: date('contract_date').notNull(),
    steps: jsonb('steps').$type<PlanStep[]>().notNull(),
    reason: text('reason'),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
    /** The accountant compared this version with the contract pages. */
    checkedBy: uuid('checked_by').references(() => users.id),
    checkedAt: timestamp('checked_at', { withTimezone: true }),
  },
  (t) => [unique('deal_payment_plans_version_uq').on(t.dealId, t.version)],
);

/** What the client pays the developer and when. */
export const dealInstallments = pgTable(
  'deal_installments',
  {
    planId: uuid('plan_id')
      .notNull()
      .references(() => dealPaymentPlans.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    /** Hundredths of a percent. */
    percent: integer('percent').notNull(),
    /** Piasters. */
    amount: bigint('amount', { mode: 'number' }).notNull(),
    dueDate: date('due_date').notNull(),
  },
  (t) => [primaryKey({ columns: [t.planId, t.position] }), index('deal_installments_due_idx').on(t.dueDate)],
);

/** Contract pages and other files. The file itself sits in private storage; this row points to it. */
export const attachments = pgTable(
  'attachments',
  {
    id: id(),
    companyId: companyId(),
    ownerType: text('owner_type'),
    ownerId: uuid('owner_id'),
    kind: text('kind').notNull().default('CONTRACT_PAGE'),
    pageNo: integer('page_no'),
    storageKey: text('storage_key').notNull(),
    fileName: text('file_name').notNull(),
    mimeType: text('mime_type').notNull(),
    size: integer('size').notNull(),
    uploadedBy: uuid('uploaded_by')
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [index('attachments_owner_idx').on(t.ownerType, t.ownerId)],
);

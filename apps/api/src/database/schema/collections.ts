// What clients pay developers on deals.
import { sql } from 'drizzle-orm';
import { bigint, bigserial, check, date, index, integer, jsonb, pgEnum, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { COLLECTION_EVENTS, type CollectionEvent } from '@nova/shared';
import { companyId, createdAt, id } from './base';
import { attachments, deals } from './deals';
import { users } from './org';

// ---------- Collections ----------

export const collectionEventEnum = pgEnum('collection_event', COLLECTION_EVENTS);

/** What the client paid the developer on a deal, with proof. A mistake is removed with a reason, never deleted. */
export const clientPayments = pgTable(
  'client_payments',
  {
    id: id(),
    companyId: companyId(),
    dealId: uuid('deal_id')
      .notNull()
      .references(() => deals.id),
    paidOn: date('paid_on').notNull(),
    /** Piasters. */
    amount: bigint('amount', { mode: 'number' }).notNull(),
    note: text('note'),
    proofId: uuid('proof_id')
      .notNull()
      .references(() => attachments.id),
    recordedBy: uuid('recorded_by')
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
    removedBy: uuid('removed_by').references(() => users.id),
    removedAt: timestamp('removed_at', { withTimezone: true }),
    removedReason: text('removed_reason'),
  },
  (t) => [index('client_payments_deal_idx').on(t.dealId), check('client_payments_amount_ck', sql`${t.amount} > 0`)],
);

/**
 * The accountant's choices for following one deal. What is due next is always worked out from the plan and the payments,
 * so a changed plan, a payment or a cancelled deal never leaves an old reminder behind.
 */
export const dealCollections = pgTable('deal_collections', {
  dealId: uuid('deal_id')
    .primaryKey()
    .references(() => deals.id, { onDelete: 'cascade' }),
  companyId: companyId(),
  /** Followed until the client has paid this share, in hundredths of a percent. */
  followPercent: integer('follow_percent').notNull().default(1000),
  /** "Remind me again", which counts only for the installment due on remindDue. */
  remindAt: timestamp('remind_at', { withTimezone: true }),
  remindDue: date('remind_due'),
  remindReason: text('remind_reason'),
  lastSentAt: timestamp('last_sent_at', { withTimezone: true }),
  /** The due day the salesman was last told their client is late on. */
  lateToldDue: date('late_told_due'),
});

/** Who recorded, removed or put off what. Append-only (0020_collection_rules.sql). */
export const collectionEvents = pgTable(
  'collection_events',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    companyId: companyId(),
    dealId: uuid('deal_id')
      .notNull()
      .references(() => deals.id),
    type: collectionEventEnum('type').notNull(),
    actorId: uuid('actor_id')
      .notNull()
      .references(() => users.id),
    data: jsonb('data').$type<CollectionEvent['data']>().notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [index('collection_events_deal_idx').on(t.dealId, t.id)],
);

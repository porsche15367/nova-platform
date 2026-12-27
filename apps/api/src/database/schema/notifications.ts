// Alerts and performance counts.
import { sql } from 'drizzle-orm';
import { boolean, date, index, integer, jsonb, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { companyId, createdAt, id } from './base';
import { leads } from './leads';
import { sessions, users } from './org';

// ---------- Alerts and performance ----------

export const notifications = pgTable(
  'notifications',
  {
    id: id(),
    companyId: companyId(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    type: text('type').notNull(),
    title: text('title').notNull(),
    body: text('body').notNull(),
    leadId: uuid('lead_id').references(() => leads.id),
    data: jsonb('data').$type<Record<string, unknown>>().notNull().default({}),
    /** Rang and popped up for this reader when sent: an action alert for someone working the lead. */
    urgent: boolean('urgent').notNull().default(false),
    readAt: timestamp('read_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    index('notifications_user_idx').on(t.userId, t.createdAt),
    // The catch-up after sign-in: this reader's unread urgent alerts.
    index('notifications_urgent_unread_idx').on(t.userId, t.createdAt).where(sql`${t.urgent} and ${t.readAt} is null`),
    index('notifications_page_idx').on(t.userId, t.companyId, t.createdAt.desc(), t.id.desc()),
    // The nightly cleanup finds old alerts by age alone.
    index('notifications_created_idx').on(t.createdAt),
  ],
);

/** When each person last opened their notifications in a company. The bell counts what arrived after it. */
export const notificationSeen = pgTable(
  'notification_seen',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    companyId: companyId(),
    seenAt: timestamp('seen_at', { withTimezone: true }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.companyId] })],
);

/** Phones that get push notifications: one row per Expo push token, owned by whoever signed in on it last. */
export const pushDevices = pgTable(
  'push_devices',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    token: text('token').notNull(),
    platform: text('platform').notNull(),
    /** The sign-in it came from: signing out, a password reset or an expired session ends its pushes. */
    sessionId: uuid('session_id')
      .notNull()
      .references(() => sessions.id, { onDelete: 'cascade' }),
    createdAt: createdAt(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('push_devices_token_uq').on(t.token), index('push_devices_user_idx').on(t.userId)],
);

/** Counts per salesman per day, updated as actions happen. Teams and units roll up from here. */
export const performanceDaily = pgTable(
  'performance_daily',
  {
    companyId: companyId(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    day: date('day').notNull(),
    callBack: integer('call_back').notNull().default(0),
    interested: integer('interested').notNull().default(0),
    meeting: integer('meeting').notNull().default(0),
    notInterested: integer('not_interested').notNull().default(0),
    notReachable: integer('not_reachable').notNull().default(0),
    reservation: integer('reservation').notNull().default(0),
    doneDeal: integer('done_deal').notNull().default(0),
    firstActions: integer('first_actions').notNull().default(0),
    responseSecondsTotal: integer('response_seconds_total').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.companyId, t.userId, t.day] })],
);

// Org units, people and access, company rules and targets.
import { bigserial, boolean, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { type AuditData, type AuditType, type CompanyRules } from '@nova/shared';
import { companies, companyId, createdAt, id, orgUnitKindEnum, roleEnum } from './base';

/** The tree inside a company: Company > Sales department > Sales manager unit > Team. Any depth. */
export const orgUnits = pgTable(
  'org_units',
  {
    id: id(),
    companyId: companyId(),
    parentId: uuid('parent_id'),
    kind: orgUnitKindEnum('kind').notNull(),
    name: text('name').notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('org_units_company_idx').on(t.companyId), index('org_units_parent_idx').on(t.parentId)],
);

// ---------- People and access ----------

export const users = pgTable('users', {
  id: id(),
  email: text('email').notNull().unique(),
  phone: text('phone'),
  name: text('name').notNull(),
  passwordHash: text('password_hash').notNull(),
  locale: text('locale').notNull().default('en'),
  theme: text('theme').notNull().default('system'),
  /** 'CEO' for group-wide access across every company. */
  groupRole: text('group_role'),
  isActive: boolean('is_active').notNull().default(true),
  failedLogins: integer('failed_logins').notNull().default(0),
  lockedUntil: timestamp('locked_until', { withTimezone: true }),
  lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
  createdAt: createdAt(),
}, (t) => [index('users_page_idx').on(t.name, t.id)]);

/** A user's role in one company and org unit. The CEO can give one person memberships in two companies. */
export const memberships = pgTable(
  'memberships',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    companyId: companyId(),
    orgUnitId: uuid('org_unit_id')
      .notNull()
      .references(() => orgUnits.id),
    role: roleEnum('role').notNull(),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [
    index('memberships_user_idx').on(t.userId),
    index('memberships_company_unit_idx').on(t.companyId, t.orgUnitId),
    uniqueIndex('memberships_user_company_unit_role_uq').on(t.userId, t.companyId, t.orgUnitId, t.role),
  ],
);

export const sessions = pgTable(
  'sessions',
  {
    id: id(),
    tokenHash: text('token_hash').notNull().unique(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    activeCompanyId: uuid('active_company_id').references(() => companies.id),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
    ip: text('ip'),
    userAgent: text('user_agent'),
    createdAt: createdAt(),
  },
  (t) => [index('sessions_user_idx').on(t.userId)],
);

/**
 * Admin changes: logins, roles, the org chart, rules and targets. Append-only: a database trigger refuses updates
 * and deletes. Null company: a change to the group itself, which only the CEO sees.
 */
export const auditEvents = pgTable(
  'audit_events',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    companyId: uuid('company_id').references(() => companies.id),
    type: text('type').$type<AuditType>().notNull(),
    actorId: uuid('actor_id')
      .notNull()
      .references(() => users.id),
    /** Whose login, role or target changed. */
    subjectId: uuid('subject_id').references(() => users.id),
    data: jsonb('data').$type<AuditData>().notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [index('audit_events_page_idx').on(t.companyId, t.id.desc().nullsLast())],
);

// ---------- Rules and targets ----------

export const companySettings = pgTable('company_settings', {
  companyId: uuid('company_id')
    .primaryKey()
    .references(() => companies.id),
  rules: jsonb('rules').$type<Partial<CompanyRules>>().notNull().default({}),
  updatedBy: uuid('updated_by').references(() => users.id),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const personalTargets = pgTable(
  'personal_targets',
  {
    id: id(),
    companyId: companyId(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    interestedPerDay: integer('interested_per_day').notNull(),
    meetingsPerWeek: integer('meetings_per_week').notNull(),
    reason: text('reason'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('personal_targets_company_user_uq').on(t.companyId, t.userId)],
);

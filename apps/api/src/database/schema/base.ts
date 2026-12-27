// Column helpers, the enums the tables share, and the companies every other table belongs to.
// Kept free of imports from the other schema files, so it always loads first.
import { sql } from 'drizzle-orm';
import { pgEnum, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { ASSIGNMENT_MODES, CAMPAIGN_STATUSES, DEAL_KINDS, FINANCE_STATUSES, FINISHINGS, LEAD_EVENT_TYPES, LEAD_KINDS, LEAD_SOURCES, LEAD_STAGES, LEAD_STATUSES, LEAD_ACTIONS, LOST_REASONS, MEETING_PLACES, MEETING_RESULTS, ORG_UNIT_KINDS, PLAN_STATUSES, PROPERTY_STATUSES, PROPERTY_TYPES, ROLES } from '@nova/shared';

export const id = () => uuid('id').primaryKey().defaultRandom();
// Set by the app on insert (the database default stays as a fallback), so all times come from one clock.
export const createdAt = () =>
  timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow()
    .$defaultFn(() => new Date());
export const companyId = () =>
  uuid('company_id')
    .notNull()
    .references(() => companies.id);

export const roleEnum = pgEnum('role', ROLES);
export const orgUnitKindEnum = pgEnum('org_unit_kind', ORG_UNIT_KINDS);
export const leadKindEnum = pgEnum('lead_kind', LEAD_KINDS);
export const leadStatusEnum = pgEnum('lead_status', LEAD_STATUSES);
export const leadStageEnum = pgEnum('lead_stage', LEAD_STAGES);
export const leadActionEnum = pgEnum('lead_action', LEAD_ACTIONS);
export const leadSourceEnum = pgEnum('lead_source', LEAD_SOURCES);
export const lostReasonEnum = pgEnum('lost_reason', LOST_REASONS);
export const meetingPlaceEnum = pgEnum('meeting_place', MEETING_PLACES);
export const meetingResultEnum = pgEnum('meeting_result', MEETING_RESULTS);
export const campaignStatusEnum = pgEnum('campaign_status', CAMPAIGN_STATUSES);
export const propertyTypeEnum = pgEnum('property_type', PROPERTY_TYPES);
export const assignmentModeEnum = pgEnum('assignment_mode', ASSIGNMENT_MODES);
export const leadEventTypeEnum = pgEnum('lead_event_type', LEAD_EVENT_TYPES);
export const propertyStatusEnum = pgEnum('property_status', PROPERTY_STATUSES);
export const finishingEnum = pgEnum('finishing', FINISHINGS);
export const dealKindEnum = pgEnum('deal_kind', DEAL_KINDS);
export const planStatusEnum = pgEnum('plan_status', PLAN_STATUSES);
export const financeStatusEnum = pgEnum('finance_status', FINANCE_STATUSES);

// ---------- Group structure ----------

export const sectors = pgTable('sectors', {
  id: id(),
  name: text('name').notNull(),
  createdAt: createdAt(),
});

export const companies = pgTable('companies', {
  id: id(),
  sectorId: uuid('sector_id').references(() => sectors.id),
  name: text('name').notNull(),
  slug: text('slug').notNull().unique(),
  /** Modules this company has, e.g. ['brokerage']. Lets brokerage be sold on its own. */
  modules: text('modules').array().notNull().default(sql`ARRAY['brokerage']::text[]`),
  createdAt: createdAt(),
});

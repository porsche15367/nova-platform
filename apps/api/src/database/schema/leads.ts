// Clients, campaigns and leads.
import { sql } from 'drizzle-orm';
import { bigint, bigserial, check, date, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid, type AnyPgColumn } from 'drizzle-orm/pg-core';
import { assignmentModeEnum, campaignStatusEnum, companyId, createdAt, id, leadActionEnum, leadEventTypeEnum, leadKindEnum, leadSourceEnum, leadStageEnum, leadStatusEnum, lostReasonEnum, meetingPlaceEnum, meetingResultEnum, propertyTypeEnum } from './base';
import { projects } from './inventory';
import { orgUnits, users } from './org';

// ---------- Clients and leads ----------

/** The person. Unique by phone inside a company. */
export const clients = pgTable(
  'clients',
  {
    id: id(),
    companyId: companyId(),
    name: text('name').notNull(),
    phone: text('phone').notNull(),
    phoneDisplay: text('phone_display').notNull(),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('clients_company_phone_uq').on(t.companyId, t.phone)],
);

/** One request from one client. A client can have several, each with its own owner and history. */
/** A marketing campaign. Every fresh lead names the one that brought it in and takes its source from the channel. */
export const campaigns = pgTable(
  'campaigns',
  {
    id: id(),
    companyId: companyId(),
    name: text('name').notNull(),
    channel: leadSourceEnum('channel').notNull(),
    /** The project it promotes, if it promotes one. */
    projectId: uuid('project_id').references((): AnyPgColumn => projects.id, { onDelete: 'set null' }),
    startsOn: date('starts_on').notNull(),
    endsOn: date('ends_on'),
    /** Total spend in EGP. */
    budget: bigint('budget', { mode: 'number' }),
    status: campaignStatusEnum('status').notNull().default('ACTIVE'),
    notes: text('notes'),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('campaigns_company_name_uq').on(t.companyId, sql`lower(${t.name})`),
    index('campaigns_page_idx').on(t.companyId, t.createdAt.desc(), t.id.desc()),
    index('campaigns_project_idx').on(t.projectId),
  ],
);

export const leads = pgTable(
  'leads',
  {
    id: id(),
    companyId: companyId(),
    clientId: uuid('client_id')
      .notNull()
      .references(() => clients.id),
    kind: leadKindEnum('kind').notNull().default('FRESH'),
    source: leadSourceEnum('source').notNull(),
    /** Null for cold calls that came from no campaign, and for leads added before campaigns existed. */
    campaignId: uuid('campaign_id').references(() => campaigns.id),
    /** Who referred the client: one of these three, or none. */
    referredByClientId: uuid('referred_by_client_id').references(() => clients.id),
    referredByUserId: uuid('referred_by_user_id').references(() => users.id),
    referredByName: text('referred_by_name'),
    project: text('project'),
    developer: text('developer'),
    propertyType: propertyTypeEnum('property_type'),
    rooms: integer('rooms'),
    bathrooms: integer('bathrooms'),
    budgetMin: bigint('budget_min', { mode: 'number' }),
    budgetMax: bigint('budget_max', { mode: 'number' }),
    note: text('note'),
    status: leadStatusEnum('status').notNull().default('NEW'),
    stage: leadStageEnum('stage').notNull().default('OPERATIONS'),
    holderUserId: uuid('holder_user_id').references(() => users.id),
    salesUnitId: uuid('sales_unit_id').references(() => orgUnits.id),
    teamId: uuid('team_id').references(() => orgUnits.id),
    salesManagerId: uuid('sales_manager_id').references(() => users.id),
    teamLeaderId: uuid('team_leader_id').references(() => users.id),
    salesmanId: uuid('salesman_id').references(() => users.id),
    assignedAt: timestamp('assigned_at', { withTimezone: true }),
    /** When the holder's time for a first action runs out. Null when nothing is timed. */
    clockDeadline: timestamp('clock_deadline', { withTimezone: true }),
    /** Bumped on every hand-off. A timer job only fires if its number still matches. */
    clockSeq: integer('clock_seq').notNull().default(0),
    clockExpiredAt: timestamp('clock_expired_at', { withTimezone: true }),
    /** 0 = none yet; 1 = same team; 2 = same unit; 3 = other unit. */
    autoSwitchLevel: integer('auto_switch_level').notNull().default(0),
    firstActionAt: timestamp('first_action_at', { withTimezone: true }),
    lastActionAt: timestamp('last_action_at', { withTimezone: true }),
    callbackAt: timestamp('callback_at', { withTimezone: true }),
    /** When the planned auto-switch is due after the clock ran out. Null when none is planned (P0-4 sweeper). */
    autoSwitchDueAt: timestamp('auto_switch_due_at', { withTimezone: true }),
    /** The booked meeting, while Meeting is the latest outcome. */
    meetingAt: timestamp('meeting_at', { withTimezone: true }),
    meetingPlace: meetingPlaceEnum('meeting_place'),
    /** Why the client isn't interested, while Not interested is the latest outcome. */
    lostReason: lostReasonEnum('lost_reason'),
    /** Not reachable in a row by the current holder. Any other outcome, or a new holder, starts it again. */
    notReachableCount: integer('not_reachable_count').notNull().default(0),
    /** When the reminder for a callback or a meeting is due and not sent yet. */
    callbackRemindAt: timestamp('callback_remind_at', { withTimezone: true }),
    /** When the alert for a missed callback, or a meeting with nothing recorded, is due and not sent yet. */
    callbackMissAt: timestamp('callback_miss_at', { withTimezone: true }),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('leads_company_stage_idx').on(t.companyId, t.stage),
    index('leads_holder_idx').on(t.holderUserId),
    index('leads_client_idx').on(t.clientId),
    index('leads_team_idx').on(t.teamId),
    index('leads_unit_idx').on(t.salesUnitId),
    index('leads_callback_idx').on(t.salesmanId, t.callbackAt),
    // For the sweeper (P0-4): running clocks, and work that is due (auto-switch, callback reminder, missed alert).
    index('leads_clock_running_idx').on(t.clockDeadline).where(sql`${t.clockExpiredAt} is null and ${t.clockDeadline} is not null`),
    index('leads_auto_switch_due_idx').on(t.autoSwitchDueAt).where(sql`${t.autoSwitchDueAt} is not null`),
    index('leads_callback_remind_idx').on(t.callbackRemindAt).where(sql`${t.callbackRemindAt} is not null`),
    index('leads_callback_miss_idx').on(t.callbackMissAt).where(sql`${t.callbackMissAt} is not null`),
    // Keyset paging: one index per list order, matching ORDER BY (NULLS LAST included) and ending with the id.
    index('leads_page_created_idx').on(t.companyId, t.createdAt.desc(), t.id.desc()),
    index('leads_page_my_idx').on(t.companyId, t.holderUserId, t.clockDeadline.asc().nullsLast(), t.callbackAt.asc().nullsLast(), t.assignedAt.desc().nullsLast(), t.id.desc()),
    index('leads_page_mine_idx').on(t.companyId, t.holderUserId, t.clockDeadline.asc().nullsLast(), t.assignedAt.asc().nullsLast(), t.id),
    index('leads_page_overdue_idx').on(t.companyId, t.clockDeadline.asc().nullsLast(), t.id).where(sql`${t.clockExpiredAt} is not null`),
    index('leads_page_callbacks_idx').on(t.holderUserId, t.callbackAt.asc().nullsLast(), t.id).where(sql`${t.status} = 'CALL_BACK'`),
    index('leads_page_meetings_idx').on(t.companyId, t.meetingAt.asc().nullsLast(), t.id).where(sql`${t.status} = 'MEETING'`),
    index('leads_campaign_idx').on(t.campaignId, t.createdAt.desc(), t.id.desc()),
    check('leads_one_referrer_ck', sql`num_nonnulls(${t.referredByClientId}, ${t.referredByUserId}, ${t.referredByName}) <= 1`),
  ],
);

export const leadAssignments = pgTable(
  'lead_assignments',
  {
    id: id(),
    companyId: companyId(),
    leadId: uuid('lead_id')
      .notNull()
      .references(() => leads.id),
    fromUserId: uuid('from_user_id').references(() => users.id),
    toUserId: uuid('to_user_id')
      .notNull()
      .references(() => users.id),
    stage: leadStageEnum('stage').notNull(),
    mode: assignmentModeEnum('mode').notNull(),
    /** Null when the system moved it. */
    byUserId: uuid('by_user_id').references(() => users.id),
    reason: text('reason'),
    createdAt: createdAt(),
  },
  (t) => [index('lead_assignments_lead_idx').on(t.leadId)],
);

export const leadActions = pgTable(
  'lead_actions',
  {
    id: id(),
    companyId: companyId(),
    leadId: uuid('lead_id')
      .notNull()
      .references(() => leads.id),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    action: leadActionEnum('action').notNull(),
    note: text('note'),
    callbackAt: timestamp('callback_at', { withTimezone: true }),
    meetingAt: timestamp('meeting_at', { withTimezone: true }),
    meetingPlace: meetingPlaceEnum('meeting_place'),
    /** What came of the meeting that was booked before this action. */
    meetingResult: meetingResultEnum('meeting_result'),
    lostReason: lostReasonEnum('lost_reason'),
    createdAt: createdAt(),
  },
  (t) => [index('lead_actions_lead_idx').on(t.leadId), index('lead_actions_user_idx').on(t.userId, t.createdAt), index('lead_actions_meeting_idx').on(t.companyId, t.meetingAt).where(sql`${t.meetingAt} is not null`)],
);

/** Append-only history. A database trigger refuses updates and deletes. Salesmen never read it. */
export const leadEvents = pgTable(
  'lead_events',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    companyId: companyId(),
    leadId: uuid('lead_id')
      .notNull()
      .references(() => leads.id),
    type: leadEventTypeEnum('type').notNull(),
    /** Null when the system did it (timer, auto-switch). */
    actorUserId: uuid('actor_user_id').references(() => users.id),
    data: jsonb('data').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [index('lead_events_lead_idx').on(t.leadId, t.id)],
);

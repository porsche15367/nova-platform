import { sql } from 'drizzle-orm';
import {
  bigint,
  bigserial,
  boolean,
  check,
  date,
  doublePrecision,
  foreignKey,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  time,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import {
  ACCOUNT_TYPES,
  ASSIGNMENT_MODES,
  CAMPAIGN_STATUSES,
  COLLECTION_EVENTS,
  DEAL_KINDS,
  ENTRY_SOURCES,
  ENTRY_STATUSES,
  FINANCE_STATUSES,
  FINISHINGS,
  INVOICE_STATUSES,
  LEAD_EVENT_TYPES,
  LEAD_KINDS,
  LEAD_SOURCES,
  LEAD_STAGES,
  LEAD_STATUSES,
  LEAD_ACTIONS,
  LOST_REASONS,
  MEETING_PLACES,
  MEETING_RESULTS,
  MONEY_KINDS,
  ORG_UNIT_KINDS,
  PLAN_STATUSES,
  CHEQUE_DIRECTIONS,
  CHEQUE_STATUSES,
  PAYMENT_KINDS,
  PAYMENT_STATUSES,
  PROPERTY_STATUSES,
  PROPERTY_TYPES,
  ROLES,
  type CandidateSource,
  type CandidateStage,
  type ContractKind,
  type OfferStatus,
  type OpeningStatus,
  type Verdict,
  type EmployeeEventData,
  type EmployeeEventType,
  type EmployeePaper,
  type SalaryStatus,
  type AccountPurpose,
  type AuditData,
  type AuditType,
  type CollectionEvent,
  type CompanyRules,
  type FinanceEventItem,
  type ChequeStep,
  type FinanceEventType,
  type PlanStep,
  type RegularEvery,
  type TermPart,
  type ShareRole,
  type SupplierTaxKind,
  type TaxKind,
  type AttendanceStatus,
  type CheckPlace,
  type FixStatus,
  type LeaveKind,
  type LeavingKind,
  type LeavingStatus,
  type LetterKind,
  type LetterStatus,
  type LeaveStatus,
  type AdvanceStatus,
  type ExtraKind,
  type PayLine,
  type PayMethod,
  type PayrollSettings,
  type PayrollStatus,
  type SlipTime,
} from '@nova/shared';

const id = () => uuid('id').primaryKey().defaultRandom();
// Set by the app on insert (the database default stays as a fallback), so all times come from one clock.
const createdAt = () =>
  timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow()
    .$defaultFn(() => new Date());
const companyId = () =>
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

// ---------- Employees ----------

/**
 * Everyone who works in a company, with a login or without. Logins and places in the org chart are given only to people
 * who have a file here. A linked file always has its login's name and phone: a trigger in 0045_employee_rules.sql keeps them.
 */
export const employees = pgTable(
  'employees',
  {
    id: id(),
    companyId: companyId(),
    /** 1, 2, 3 in each company. */
    number: integer('number').notNull(),
    userId: uuid('user_id').references(() => users.id),
    name: text('name').notNull(),
    nameAr: text('name_ar'),
    phone: text('phone'),
    /** A national ID, which also holds the birth date, or a passport. */
    idNumber: text('id_number'),
    address: text('address'),
    emergencyName: text('emergency_name'),
    emergencyPhone: text('emergency_phone'),
    jobTitle: text('job_title'),
    startDate: date('start_date'),
    trialEnd: date('trial_end'),
    contractKind: text('contract_kind').$type<ContractKind>(),
    contractEnd: date('contract_end'),
    insuranceNumber: text('insurance_number'),
    /** What social insurance is counted on a month, when it is not the salary. */
    insuredPay: bigint('insured_pay', { mode: 'number' }),
    bankName: text('bank_name'),
    bankAccount: text('bank_account'),
    /** Their own hours, when they are not the company's. */
    startsAt: time('starts_at'),
    endsAt: time('ends_at'),
    /** False for people who never check in, such as the general manager. */
    checksIn: boolean('checks_in').notNull().default(true),
    /** Days of annual leave in their contract, when it is not the law's number. */
    leaveDays: integer('leave_days'),
    leftOn: date('left_on'),
    leftReason: text('left_reason'),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('employees_number_uq').on(t.companyId, t.number),
    uniqueIndex('employees_user_uq').on(t.companyId, t.userId),
    uniqueIndex('employees_id_number_uq').on(t.companyId, t.idNumber),
    index('employees_page_idx').on(t.companyId, t.name, t.id),
    index('employees_user_idx').on(t.userId),
    check('employees_hours_ck', sql`(${t.startsAt} is null) = (${t.endsAt} is null) and ${t.startsAt} < ${t.endsAt}`),
    check('employees_contract_ck', sql`${t.contractEnd} is null or ${t.contractKind} = 'FIXED'`),
  ],
);

/** What someone is paid a month, from a day on. HR asks and the CEO approves. Never overwritten: a raise is a new line. */
export const employeeSalaries = pgTable(
  'employee_salaries',
  {
    id: id(),
    companyId: companyId(),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => employees.id),
    /** In piasters. */
    salary: bigint('salary', { mode: 'number' }).notNull(),
    allowances: bigint('allowances', { mode: 'number' }).notNull(),
    startsOn: date('starts_on').notNull(),
    reason: text('reason'),
    status: text('status').$type<SalaryStatus>().notNull(),
    askedBy: uuid('asked_by')
      .notNull()
      .references(() => users.id),
    decidedBy: uuid('decided_by').references(() => users.id),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    note: text('note'),
    createdAt: createdAt(),
  },
  (t) => [
    index('employee_salaries_idx').on(t.employeeId, t.startsOn.desc()),
    uniqueIndex('employee_salaries_one_waiting_uq').on(t.employeeId).where(sql`${t.status} = 'PENDING'`),
    check('employee_salaries_amount_ck', sql`${t.salary} > 0 and ${t.allowances} >= 0`),
  ],
);

/** Copies of an employee's papers, apart from the sales attachments: only HR, the CEO and the employee open them. */
export const employeeDocuments = pgTable(
  'employee_documents',
  {
    id: id(),
    companyId: companyId(),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => employees.id),
    kind: text('kind').$type<EmployeePaper>().notNull(),
    storageKey: text('storage_key').notNull(),
    fileName: text('file_name').notNull(),
    mimeType: text('mime_type').notNull(),
    size: integer('size').notNull(),
    expiresOn: date('expires_on'),
    uploadedBy: uuid('uploaded_by')
      .notNull()
      .references(() => users.id),
    /** Taken off the file. The copy itself is kept. */
    removedAt: timestamp('removed_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index('employee_documents_idx').on(t.employeeId)],
);

/** What happened to a file. Append-only, and apart from the admin record, because the GM reads that and it would show salaries. */
export const employeeEvents = pgTable(
  'employee_events',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    companyId: companyId(),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => employees.id),
    type: text('type').$type<EmployeeEventType>().notNull(),
    actorId: uuid('actor_id').references(() => users.id),
    data: jsonb('data').$type<EmployeeEventData>().notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [index('employee_events_idx').on(t.employeeId, t.id.desc())],
);

/** Which dates HR was already told about, and which requests still waited, so nobody is told twice. A changed date is a new one. */
export const employeeReminders = pgTable(
  'employee_reminders',
  {
    /** The employee, the paper, or the request. */
    subjectId: uuid('subject_id').notNull(),
    kind: text('kind').$type<'CONTRACT' | 'TRIAL' | 'PAPER' | 'LEAVE' | 'FIX' | 'ADVANCE'>().notNull(),
    day: date('day').notNull(),
    /** Ahead of the day, or on it. For a request: the first reminder, or the one that goes a level up. */
    onDay: boolean('on_day').notNull(),
    sentAt: timestamp('sent_at', { withTimezone: true }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.subjectId, t.kind, t.day, t.onDay] })],
);

/** How someone's work here ends: a resignation, or HR's own decision with a last day. The file is closed once it is DONE. */
export const employeeLeavings = pgTable(
  'employee_leavings',
  {
    id: id(),
    companyId: companyId(),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => employees.id),
    kind: text('kind').$type<LeavingKind>().notNull(),
    status: text('status').$type<LeavingStatus>().notNull(),
    lastDay: date('last_day').notNull(),
    reason: text('reason').notNull(),
    askedBy: uuid('asked_by')
      .notNull()
      .references(() => users.id),
    /** Null when nobody answered in time, and the law accepted it. */
    decidedBy: uuid('decided_by').references(() => users.id),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    note: text('note'),
    remindedAt: timestamp('reminded_at', { withTimezone: true }),
    /** The payroll that pays the last salary, and the unused days of leave it pays, in hundredths. */
    settledRunId: uuid('settled_run_id').references((): AnyPgColumn => payrollRuns.id),
    settledDays: integer('settled_days'),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('employee_leavings_open_uq').on(t.employeeId).where(sql`${t.status} in ('ASKED', 'ACCEPTED')`),
    index('employee_leavings_idx').on(t.companyId, t.status),
    index('employee_leavings_run_idx').on(t.settledRunId),
  ],
);

/** A laptop, a phone, a SIM or keys that someone holds for the company. */
export const employeeProperty = pgTable(
  'employee_property',
  {
    id: id(),
    companyId: companyId(),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => employees.id),
    name: text('name').notNull(),
    details: text('details'),
    givenOn: date('given_on').notNull(),
    givenBy: uuid('given_by')
      .notNull()
      .references(() => users.id),
    confirmedAt: timestamp('confirmed_at', { withTimezone: true }),
    returnedOn: date('returned_on'),
    returnedTo: uuid('returned_to').references(() => users.id),
    returnNote: text('return_note'),
    createdAt: createdAt(),
  },
  (t) => [index('employee_property_idx').on(t.employeeId), check('employee_property_dates', sql`${t.returnedOn} >= ${t.givenOn}`)],
);

/** A letter from HR, such as a salary letter for a bank. */
export const employeeLetters = pgTable(
  'employee_letters',
  {
    id: id(),
    companyId: companyId(),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => employees.id),
    kind: text('kind').$type<LetterKind>().notNull(),
    language: text('language').$type<'ar' | 'en'>().notNull(),
    addressedTo: text('addressed_to'),
    status: text('status').$type<LetterStatus>().notNull().default('ASKED'),
    askedBy: uuid('asked_by')
      .notNull()
      .references(() => users.id),
    decidedBy: uuid('decided_by').references(() => users.id),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    note: text('note'),
    createdAt: createdAt(),
  },
  (t) => [index('employee_letters_idx').on(t.employeeId), index('employee_letters_open_idx').on(t.companyId).where(sql`${t.status} = 'ASKED'`)],
);

/** Jobs the company is hiring for. A manager or HR asks, and the CEO approves. */
export const jobOpenings = pgTable(
  'job_openings',
  {
    id: id(),
    companyId: companyId(),
    title: text('title').notNull(),
    orgUnitId: uuid('org_unit_id').references(() => orgUnits.id, { onDelete: 'set null' }),
    wanted: integer('wanted').notNull(),
    reason: text('reason').notNull(),
    salaryFrom: bigint('salary_from', { mode: 'number' }),
    salaryTo: bigint('salary_to', { mode: 'number' }),
    status: text('status').$type<OpeningStatus>().notNull(),
    askedBy: uuid('asked_by')
      .notNull()
      .references(() => users.id),
    decidedBy: uuid('decided_by').references(() => users.id),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    note: text('note'),
    createdAt: createdAt(),
  },
  (t) => [index('job_openings_idx').on(t.companyId, t.createdAt.desc()), check('job_openings_wanted', sql`${t.wanted} > 0`)],
);

export const candidates = pgTable(
  'candidates',
  {
    id: id(),
    companyId: companyId(),
    openingId: uuid('opening_id')
      .notNull()
      .references(() => jobOpenings.id),
    name: text('name').notNull(),
    phone: text('phone').notNull(),
    /** The last ten digits, to find the same person again. */
    phoneKey: text('phone_key').notNull(),
    email: text('email'),
    source: text('source').$type<CandidateSource>().notNull(),
    /** The colleague who sent them. */
    referredBy: uuid('referred_by').references(() => users.id),
    expects: bigint('expects', { mode: 'number' }),
    cvKey: text('cv_key'),
    cvName: text('cv_name'),
    cvType: text('cv_type'),
    cvSize: integer('cv_size'),
    stage: text('stage').$type<CandidateStage>().notNull().default('NEW'),
    endNote: text('end_note'),
    employeeId: uuid('employee_id').references(() => employees.id),
    addedBy: uuid('added_by')
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    // Once for a job, whoever sends them.
    uniqueIndex('candidates_once').on(t.openingId, t.phoneKey),
    index('candidates_phone_idx').on(t.companyId, t.phoneKey),
    index('candidates_referred_idx').on(t.referredBy).where(sql`${t.referredBy} is not null`),
  ],
);

export const candidateNotes = pgTable(
  'candidate_notes',
  {
    id: id(),
    candidateId: uuid('candidate_id')
      .notNull()
      .references(() => candidates.id, { onDelete: 'cascade' }),
    text: text('text').notNull(),
    addedBy: uuid('added_by')
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [index('candidate_notes_idx').on(t.candidateId)],
);

export const interviews = pgTable(
  'interviews',
  {
    id: id(),
    companyId: companyId(),
    candidateId: uuid('candidate_id')
      .notNull()
      .references(() => candidates.id, { onDelete: 'cascade' }),
    interviewerId: uuid('interviewer_id')
      .notNull()
      .references(() => users.id),
    at: timestamp('at', { withTimezone: true }).notNull(),
    place: text('place').notNull(),
    bookedBy: uuid('booked_by')
      .notNull()
      .references(() => users.id),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    verdict: text('verdict').$type<Verdict>(),
    feedback: text('feedback'),
    answeredAt: timestamp('answered_at', { withTimezone: true }),
    /** When the interviewer was reminded, and when they were asked for an answer. */
    remindedAt: timestamp('reminded_at', { withTimezone: true }),
    chasedAt: timestamp('chased_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index('interviews_candidate_idx').on(t.candidateId), index('interviews_interviewer_idx').on(t.interviewerId, t.at), index('interviews_open_idx').on(t.at).where(sql`${t.cancelledAt} is null and ${t.verdict} is null`)],
);

/** What a candidate is offered. The CEO approves it, and it becomes the salary on the file once they accept. */
export const jobOffers = pgTable(
  'job_offers',
  {
    id: id(),
    companyId: companyId(),
    candidateId: uuid('candidate_id')
      .notNull()
      .references(() => candidates.id, { onDelete: 'cascade' }),
    jobTitle: text('job_title').notNull(),
    salary: bigint('salary', { mode: 'number' }).notNull(),
    allowances: bigint('allowances', { mode: 'number' }).notNull(),
    startsOn: date('starts_on').notNull(),
    contractKind: text('contract_kind').$type<ContractKind>().notNull(),
    contractEnd: date('contract_end'),
    status: text('status').$type<OfferStatus>().notNull(),
    askedBy: uuid('asked_by')
      .notNull()
      .references(() => users.id),
    decidedBy: uuid('decided_by').references(() => users.id),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    note: text('note'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('job_offers_live').on(t.candidateId).where(sql`${t.status} in ('PENDING', 'APPROVED')`), index('job_offers_idx').on(t.candidateId)],
);

// ---------- Attendance ----------

/** The offices. Checking in works inside one of them. */
export const workPlaces = pgTable(
  'work_places',
  {
    id: id(),
    companyId: companyId(),
    name: text('name').notNull(),
    lat: doublePrecision('lat').notNull(),
    lng: doublePrecision('lng').notNull(),
    /** In meters. */
    radius: integer('radius').notNull(),
    removedAt: timestamp('removed_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index('work_places_idx').on(t.companyId), check('work_places_ck', sql`${t.radius} > 0 and abs(${t.lat}) <= 90 and abs(${t.lng}) <= 180`)],
);

/** The working week. A change is a new line and the newest counts, so it is always known who changed the hours and when. */
export const attendanceRules = pgTable(
  'attendance_rules',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    companyId: companyId(),
    /** 0 is Sunday. */
    workDays: integer('work_days').array().notNull(),
    startsAt: time('starts_at').notNull(),
    endsAt: time('ends_at').notNull(),
    grace: integer('grace').notNull(),
    /** Nobody is late or absent before this day. */
    since: date('since').notNull(),
    setBy: uuid('set_by')
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [index('attendance_rules_idx').on(t.companyId, t.id.desc()), check('attendance_rules_ck', sql`${t.startsAt} < ${t.endsAt} and ${t.grace} between 0 and 120`)],
);

export const holidays = pgTable(
  'holidays',
  {
    companyId: companyId(),
    day: date('day').notNull(),
    name: text('name').notNull(),
    addedBy: uuid('added_by')
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.companyId, t.day] })],
);

/** One line for each employee and day. The hours of the day are kept on it, so later changes to the rules never change the past. */
export const attendanceDays = pgTable(
  'attendance_days',
  {
    id: id(),
    companyId: companyId(),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => employees.id),
    day: date('day').notNull(),
    status: text('status').$type<AttendanceStatus>().notNull(),
    /** Null on a day off. */
    dueIn: time('due_in'),
    dueOut: time('due_out'),
    checkIn: timestamp('check_in', { withTimezone: true }),
    checkOut: timestamp('check_out', { withTimezone: true }),
    inAt: text('in_at').$type<CheckPlace>(),
    outAt: text('out_at').$type<CheckPlace>(),
    /** The office they checked in at. */
    placeId: uuid('place_id').references(() => workPlaces.id),
    /** Kept only when they were not in an office. */
    inLat: doublePrecision('in_lat'),
    inLng: doublePrecision('in_lng'),
    outLat: doublePrecision('out_lat'),
    outLng: doublePrecision('out_lng'),
    device: text('device'),
    /** The client meeting that let them check in away, or covered the morning. */
    meetingLeadId: uuid('meeting_lead_id').references((): AnyPgColumn => leads.id),
    meetingAt: timestamp('meeting_at', { withTimezone: true }),
    late: integer('late').notNull().default(0),
    early: integer('early').notNull().default(0),
    /** The correction that last changed this day. */
    fixId: uuid('fix_id').references((): AnyPgColumn => attendanceFixes.id),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('attendance_days_uq').on(t.employeeId, t.day),
    index('attendance_days_board_idx').on(t.companyId, t.day),
    check('attendance_days_ck', sql`(${t.status} = 'PRESENT') = (${t.checkIn} is not null) and (${t.checkOut} is null or ${t.checkOut} >= ${t.checkIn}) and ${t.late} >= 0 and ${t.early} >= 0`),
  ],
);

/** Corrections: asked for by the employee and decided by HR, or made by HR. The history of every change to a day. */
export const attendanceFixes = pgTable(
  'attendance_fixes',
  {
    id: id(),
    companyId: companyId(),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => employees.id),
    day: date('day').notNull(),
    /** What the day should be. */
    dayStatus: text('day_status').$type<AttendanceStatus>().notNull(),
    checkIn: time('check_in'),
    checkOut: time('check_out'),
    reason: text('reason').notNull(),
    status: text('status').$type<FixStatus>().notNull(),
    askedBy: uuid('asked_by')
      .notNull()
      .references(() => users.id),
    decidedBy: uuid('decided_by').references(() => users.id),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    note: text('note'),
    /** The day as it was before. */
    was: jsonb('was').$type<{ status: AttendanceStatus; checkIn: string | null; checkOut: string | null } | null>(),
    createdAt: createdAt(),
  },
  (t) => [
    index('attendance_fixes_idx').on(t.employeeId, t.day),
    index('attendance_fixes_waiting_idx').on(t.companyId, t.createdAt).where(sql`${t.status} = 'PENDING'`),
    uniqueIndex('attendance_fixes_one_waiting_uq').on(t.employeeId, t.day).where(sql`${t.status} = 'PENDING'`),
  ],
);

/** Days whose missing people were written down as absent. Each day is closed once. */
export const attendanceClosed = pgTable('attendance_closed', { companyId: companyId(), day: date('day').notNull(), closedAt: createdAt() }, (t) => [primaryKey({ columns: [t.companyId, t.day] })]);

/** Who was already reminded to check in or out. */
export const attendanceTold = pgTable(
  'attendance_told',
  {
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => employees.id),
    day: date('day').notNull(),
    kind: text('kind').$type<'IN' | 'OUT'>().notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.employeeId, t.day, t.kind] })],
);

// ---------- Leave ----------

/** Requests for time off: the manager answers first, then HR. HR can also enter one. */
export const leaveRequests = pgTable(
  'leave_requests',
  {
    id: id(),
    companyId: companyId(),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => employees.id),
    kind: text('kind').$type<LeaveKind>().notNull(),
    fromDay: date('from_day').notNull(),
    toDay: date('to_day').notNull(),
    /** For a permission of some hours on one day. */
    startsAt: time('starts_at'),
    endsAt: time('ends_at'),
    /** Working days, or calendar days for the kinds counted so. */
    days: integer('days').notNull(),
    /** Percent of the day's pay. */
    pay: integer('pay').notNull(),
    reason: text('reason'),
    status: text('status').$type<LeaveStatus>().notNull(),
    managerId: uuid('manager_id').references(() => users.id),
    managerSaidAt: timestamp('manager_said_at', { withTimezone: true }),
    askedBy: uuid('asked_by')
      .notNull()
      .references(() => users.id),
    decidedBy: uuid('decided_by').references(() => users.id),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    note: text('note'),
    paperKey: text('paper_key'),
    paperName: text('paper_name'),
    paperType: text('paper_type'),
    paperSize: integer('paper_size'),
    createdAt: createdAt(),
  },
  (t) => [
    index('leave_requests_idx').on(t.employeeId, t.fromDay),
    index('leave_requests_days_idx').on(t.companyId, t.toDay),
    index('leave_requests_waiting_idx').on(t.companyId, t.createdAt).where(sql`${t.status} in ('MANAGER', 'HR')`),
    check('leave_requests_ck', sql`${t.fromDay} <= ${t.toDay} and ${t.days} >= 0 and ${t.pay} between 0 and 100 and (${t.kind} = 'HOURS') = (${t.startsAt} is not null and ${t.endsAt} is not null) and (${t.kind} <> 'HOURS' or (${t.fromDay} = ${t.toDay} and ${t.startsAt} < ${t.endsAt}))`),
  ],
);

/** Days HR added to or took off someone's balance, such as leave taken before Nova. */
export const leaveAdjustments = pgTable(
  'leave_adjustments',
  {
    id: id(),
    companyId: companyId(),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => employees.id),
    days: integer('days').notNull(),
    reason: text('reason').notNull(),
    addedBy: uuid('added_by')
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [index('leave_adjustments_idx').on(t.employeeId)],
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

// ---------- Inventory: developer > project > property ----------

export const developers = pgTable(
  'developers',
  {
    id: id(),
    companyId: companyId(),
    name: text('name').notNull(),
    notes: text('notes'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('developers_company_name_uq').on(t.companyId, sql`lower(${t.name})`), index('developers_page_idx').on(t.companyId, t.name, t.id)],
);

export const projects = pgTable(
  'projects',
  {
    id: id(),
    companyId: companyId(),
    developerId: uuid('developer_id')
      .notNull()
      .references(() => developers.id),
    name: text('name').notNull(),
    location: text('location'),
    deliveryYear: integer('delivery_year'),
    notes: text('notes'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('projects_developer_name_uq').on(t.developerId, sql`lower(${t.name})`), index('projects_company_idx').on(t.companyId), index('projects_page_idx').on(t.developerId, t.name, t.id)],
);

/** One unit the company can sell. Code is the developer's unit number, unique inside its project. */
export const properties = pgTable(
  'properties',
  {
    id: id(),
    companyId: companyId(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id),
    code: text('code').notNull(),
    propertyType: propertyTypeEnum('property_type').notNull(),
    building: text('building'),
    floor: integer('floor'),
    areaSqm: integer('area_sqm'),
    rooms: integer('rooms'),
    bathrooms: integer('bathrooms'),
    finishing: finishingEnum('finishing'),
    /** Whole Egyptian pounds. */
    price: bigint('price', { mode: 'number' }).notNull(),
    status: propertyStatusEnum('status').notNull().default('AVAILABLE'),
    notes: text('notes'),
    createdAt: createdAt(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow().$defaultFn(() => new Date()),
  },
  (t) => [
    uniqueIndex('properties_project_code_uq').on(t.projectId, sql`lower(${t.code})`),
    index('properties_company_status_idx').on(t.companyId, t.status),
    index('properties_page_idx').on(t.projectId, t.code, t.id),
  ],
);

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

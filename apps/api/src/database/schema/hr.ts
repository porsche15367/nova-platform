// Employee files, hiring.
import { sql } from 'drizzle-orm';
import { bigint, bigserial, boolean, check, date, index, integer, jsonb, pgTable, primaryKey, text, time, timestamp, uniqueIndex, uuid, type AnyPgColumn } from 'drizzle-orm/pg-core';
import { type CandidateSource, type CandidateStage, type ContractKind, type OfferStatus, type OpeningStatus, type Verdict, type EmployeeEventData, type EmployeeEventType, type EmployeePaper, type SalaryStatus, type LeavingKind, type LeavingStatus, type LetterKind, type LetterStatus } from '@nova/shared';
import { companyId, createdAt, id } from './base';
import { orgUnits, users } from './org';
import { payrollRuns } from './payroll';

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

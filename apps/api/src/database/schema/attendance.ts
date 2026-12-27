// Attendance and leave.
import { sql } from 'drizzle-orm';
import { bigserial, check, date, doublePrecision, index, integer, jsonb, pgTable, primaryKey, text, time, timestamp, uniqueIndex, uuid, type AnyPgColumn } from 'drizzle-orm/pg-core';
import { type AttendanceStatus, type CheckPlace, type FixStatus, type LeaveKind, type LeaveStatus } from '@nova/shared';
import { companyId, createdAt, id } from './base';
import { employees } from './hr';
import { leads } from './leads';
import { users } from './org';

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

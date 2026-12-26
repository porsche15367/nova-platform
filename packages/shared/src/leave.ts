import type { PersonRef } from './api-types';

/** HOURS is a permission to come late or leave early, and AWAY is a working day somewhere else, such as a site. */
export const LEAVE_KINDS = ['ANNUAL', 'CASUAL', 'SICK', 'HOURS', 'AWAY', 'UNPAID', 'MATERNITY', 'PATERNITY', 'HAJJ', 'OTHER'] as const;
export type LeaveKind = (typeof LEAVE_KINDS)[number];

export const LEAVE_STATUSES = ['MANAGER', 'HR', 'APPROVED', 'REJECTED', 'CANCELLED'] as const;
/** Waiting for the manager, then for HR. */
export type LeaveStatus = (typeof LEAVE_STATUSES)[number];

/** Taken from the yearly balance. Casual leave is part of it. */
export const FROM_BALANCE: readonly LeaveKind[] = ['ANNUAL', 'CASUAL'];
/** Counted in calendar days, days off included. */
export const CALENDAR_KINDS: readonly LeaveKind[] = ['MATERNITY', 'HAJJ'];
/** Can be asked for after the fact. */
export const LATE_KINDS: readonly LeaveKind[] = ['CASUAL', 'SICK', 'OTHER', 'HOURS', 'AWAY', 'PATERNITY'];
/** HR decides how much of the day is paid. The rest follow from the kind. */
export const PAY_CHOICE_KINDS: readonly LeaveKind[] = ['SICK', 'OTHER'];
export const PAY_CHOICES = [100, 75, 50, 0] as const;

/** Egypt's labour law, 14 of 2025. */
export const LEAVE_LAW = {
  firstYear: 15,
  yearly: 21,
  senior: 30,
  seniorYears: 10,
  seniorAge: 50,
  /** Annual leave can be taken after this many months of service. */
  afterMonths: 6,
  casualYear: 7,
  casualOnce: 2,
  maternityDays: 120,
  /** Maternity and paternity leave, in someone's whole service. */
  births: 3,
  paternityDays: 1,
  hajjDays: 30,
  hajjAfterYears: 5,
} as const;
/** How far back a request can reach, and how far ahead. */
export const LEAVE_BACK_DAYS = 31;
export const LEAVE_AHEAD_DAYS = 365;

export const LEAVE_ERRORS = [
  'LEAVE_DATES',
  'LEAVE_PAST',
  'LEAVE_NO_DAYS',
  'LEAVE_OVERLAP',
  'LEAVE_BALANCE',
  'LEAVE_EARLY',
  'LEAVE_NO_START',
  'LEAVE_CASUAL_ONCE',
  'LEAVE_CASUAL_YEAR',
  'LEAVE_LIMIT',
  'LEAVE_HAJJ',
  'LEAVE_REASON',
  'LEAVE_MOVED',
  'LEAVE_NOT_YOURS',
] as const;
export type LeaveError = (typeof LEAVE_ERRORS)[number];

function addYears(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCFullYear(d.getUTCFullYear() + n);
  return d.toISOString().slice(0, 10);
}
/** The same day some months later, or the month's last day when it is shorter. */
export function monthsAfter(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  const end = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n + 1, 0));
  if (d.getUTCDate() < end.getUTCDate()) end.setUTCDate(d.getUTCDate());
  return end.toISOString().slice(0, 10);
}

/** The year of service a day falls in: 0 is the first. Leave is counted by these years, from the start date. */
export function serviceYear(start: string, day: string): { n: number; from: string; next: string } {
  let n = Math.max(0, Number(day.slice(0, 4)) - Number(start.slice(0, 4)));
  if (n > 0 && addYears(start, n) > day) n--;
  return { n, from: addYears(start, n), next: addYears(start, n + 1) };
}

/** Days of annual leave in a year of service, by law unless the contract gives its own number. */
export function yearlyDays(start: string, n: number, birth: string | null, own: number | null): number {
  if (own !== null) return own;
  const from = addYears(start, n);
  if (n >= LEAVE_LAW.seniorYears || (birth && addYears(birth, LEAVE_LAW.seniorAge) <= from)) return LEAVE_LAW.senior;
  return n === 0 ? LEAVE_LAW.firstYear : LEAVE_LAW.yearly;
}

export interface LeaveInput {
  kind: LeaveKind;
  from: string;
  to: string;
  /** HH:MM, for a permission of some hours on one day. */
  startsAt?: string | null;
  endsAt?: string | null;
  reason?: string | null;
}

export interface LeaveBalance {
  /** Null until HR enters the start date. */
  year: { from: string; to: string; days: number } | null;
  used: number;
  /** Asked for and not decided yet. */
  waiting: number;
  /** What can still be taken, with what is carried from earlier years and HR's corrections. */
  left: number;
  casualLeft: number;
  /** The first day annual leave can be taken. */
  annualFrom: string | null;
}

/** What a request would mean, before it is sent. */
export interface LeavePreview {
  days: number;
  left: number | null;
  /** Client meetings already booked in these days. */
  meetings: number;
  /** Candidates they are booked to interview in these days. */
  interviews: number;
  /** Colleagues of the same team who are off in these days. */
  alsoOff: string[];
}

export interface LeaveItem extends LeaveInput {
  id: string;
  employeeId: string;
  name: string;
  jobTitle: string | null;
  days: number;
  /** Percent of the day's pay. */
  pay: number;
  status: LeaveStatus;
  /** Whose answer comes first, while it waits for the manager. */
  manager: PersonRef | null;
  askedBy: PersonRef;
  askedAt: string;
  decidedBy: PersonRef | null;
  note: string | null;
  /** A medical note or another paper came with it. */
  paper: string | null;
}

export interface LeaveToDecide extends LeaveItem {
  preview: LeavePreview;
  /** This reader's answer is the last one. */
  final: boolean;
}

export interface OwnLeave {
  balance: LeaveBalance;
  items: LeaveItem[];
}

export interface EmployeeLeave extends OwnLeave {
  /** Their contract's own number of days a year, or null for the law's. */
  ownDays: number | null;
  adjustments: Array<{ id: string; days: number; reason: string; by: string; at: string }>;
}

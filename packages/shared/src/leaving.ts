import type { PersonRef } from './api-types';

export const LEAVING_KINDS = ['RESIGNATION', 'CONTRACT_END', 'TRIAL', 'AGREED', 'DISMISSAL', 'RETIREMENT', 'OTHER'] as const;
export type LeavingKind = (typeof LEAVING_KINDS)[number];

/** ASKED is a resignation HR has not answered. ACCEPTED people work until their last day. DONE closes the file. */
export const LEAVING_STATUSES = ['ASKED', 'ACCEPTED', 'REFUSED', 'WITHDRAWN', 'DONE'] as const;
export type LeavingStatus = (typeof LEAVING_STATUSES)[number];

/** Labour law 14 of 2025 and ministerial decree 187 of 2025. */
export const LEAVING_LAW = {
  /** Months of notice in an open-ended contract. */
  noticeMonths: 3,
  /** A resignation nobody answered in this many days counts as accepted. */
  answerDays: 10,
  /** And the employee can still take it back this many days after it was accepted. */
  withdrawDays: 10,
  /** The company gives a service certificate this many days after it is asked for. */
  certificateDays: 15,
} as const;
/** How far ahead a last day can be. */
export const LEAVING_AHEAD_DAYS = 366;

export interface Leaving {
  id: string;
  kind: LeavingKind;
  status: LeavingStatus;
  lastDay: string;
  reason: string;
  askedBy: PersonRef;
  askedAt: string;
  decidedAt: string | null;
  note: string | null;
  /** The employee can take the resignation back until this day, or null when it is too late. */
  withdrawUntil: string | null;
}

/** What has to be true before someone starts well, in the order it is usually done. */
export const JOIN_STEPS = ['FILE', 'SALARY', 'LOGIN', 'PLACE'] as const;
export type JoinStep = (typeof JOIN_STEPS)[number];
/** What has to be closed when someone leaves. */
export const LEAVE_STEPS = ['LOGIN', 'PROPERTY', 'CASH', 'ADVANCE', 'DAYS', 'COMMISSION', 'INTERVIEWS', 'CERTIFICATE'] as const;
export type LeaveStep = (typeof LEAVE_STEPS)[number];
export interface LeaveStepItem {
  step: LeaveStep;
  done: boolean;
  /** Things still held, money still owed in piasters, or unused days of leave in hundredths. */
  n: number;
}

export interface Joiner {
  id: string;
  name: string;
  jobTitle: string | null;
  startDate: string | null;
  missing: JoinStep[];
}
export interface Leaver {
  employeeId: string;
  name: string;
  jobTitle: string | null;
  leaving: Leaving;
  steps: LeaveStepItem[];
}

export interface HeldInput {
  name: string;
  /** A serial number, a SIM number or the state it is in. */
  details?: string | null;
  givenOn: string;
}
export interface HeldItem extends HeldInput {
  id: string;
  /** When the employee said they have it. */
  confirmedAt: string | null;
  returnedOn: string | null;
  returnNote: string | null;
}

export const LETTER_KINDS = ['EMPLOYMENT', 'SALARY', 'EXPERIENCE'] as const;
export type LetterKind = (typeof LETTER_KINDS)[number];
export const LETTER_STATUSES = ['ASKED', 'READY', 'REFUSED', 'CANCELLED'] as const;
export type LetterStatus = (typeof LETTER_STATUSES)[number];
export interface LetterInput {
  kind: LetterKind;
  language: 'ar' | 'en';
  /** Such as a bank or an embassy. */
  addressedTo?: string | null;
}
export interface LetterItem extends Required<LetterInput> {
  id: string;
  employeeId: string;
  name: string;
  status: LetterStatus;
  askedAt: string;
  /** The day the law gives the company to hand it over. */
  dueOn: string;
  note: string | null;
}
/** Everything a letter prints. */
export interface LetterDetail extends LetterItem {
  company: string;
  nameAr: string | null;
  idNumber: string | null;
  jobTitle: string | null;
  startDate: string | null;
  leftOn: string | null;
  /** Salary with allowances a month in piasters, only in a salary letter. */
  salary: number | null;
}

/** Everything waiting for HR when people come and go. */
export interface Moves {
  joining: Joiner[];
  leaving: Leaver[];
  letters: LetterItem[];
}

/** What someone holds and asked for, on their own page and on their file. */
export interface EmployeeMoves {
  leaving: (Leaving & { steps: LeaveStepItem[] }) | null;
  property: HeldItem[];
  letters: LetterItem[];
  /** The earliest last day their contract's notice allows, for a resignation sent today. */
  noticeUntil: string;
}

export const LEAVING_ERRORS = ['LEAVING_OPEN', 'LEAVING_MOVED', 'LEAVING_LATE', 'LETTER_MOVED', 'LETTER_WAITING', 'PROPERTY_BACK'] as const;
export type LeavingError = (typeof LEAVING_ERRORS)[number];

/** The part of a year of service that was worked, as days of leave in hundredths. */
export function accruedDays(yearly: number, from: string, next: string, last: string): number {
  const at = (d: string) => Date.parse(`${d}T00:00:00Z`) / 86_400_000;
  const share = Math.min(1, Math.max(0, (at(last) + 1 - at(from)) / (at(next) - at(from))));
  return Math.round(yearly * share * 100);
}

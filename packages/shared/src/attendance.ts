import type { PersonRef } from './api-types';
import type { LeaveKind } from './leave';

/** What the record of a day says. Everything else about the day is worked out from the times. */
export const ATTENDANCE_STATUSES = ['PRESENT', 'EXCUSED', 'ABSENT'] as const;
export type AttendanceStatus = (typeof ATTENDANCE_STATUSES)[number];

/**
 * How a day reads: EXCUSED is a client meeting outside the office instead of the morning check-in, NOT_YET is today
 * before anything happened, and NO_LOGIN is someone who can't check in and counts as present unless HR says otherwise.
 */
export const ATTENDANCE_STATES = ['PRESENT', 'LATE', 'EXCUSED', 'ABSENT', 'NOT_YET', 'LEAVE', 'OFF', 'NO_LOGIN', 'FREE'] as const;
export type AttendanceState = (typeof ATTENDANCE_STATES)[number];

/** Where someone was when they checked in or out: inside an office, out for a client meeting, or entered by HR. */
export type CheckPlace = 'OFFICE' | 'MEETING' | 'HR';

/** A phone's location is never exact. Up to this much of its own error counts in the employee's favour. */
export const LOCATION_SLACK_M = 50;
/** A location vaguer than this says nothing about being inside the office. */
export const LOCATION_WORST_M = 300;
export const RADIUS_MIN_M = 30;
export const RADIUS_MAX_M = 1000;
/** People ask to fix a day up to this many days back. */
export const FIX_DAYS = 31;

export const ATTENDANCE_ERRORS = [
  'NOT_READY',
  'FAR',
  'VAGUE',
  'ALREADY_IN',
  'NOT_IN',
  'NOT_WORKING',
  'FIX_DAY',
  'FIX_TIMES',
  'FIX_WAITING',
  'FIX_MOVED',
  'HOLIDAY_TAKEN',
  'HOURS',
  'NEEDS_PLACE',
] as const;
export type AttendanceError = (typeof ATTENDANCE_ERRORS)[number];

/** Meters between two points on the ground. */
export function metersBetween(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return Math.round(2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(h))));
}

/** Minutes since midnight of HH:MM or HH:MM:SS. */
export function minutesOf(time: string): number {
  const [h, m] = time.split(':').map(Number);
  return h * 60 + m;
}

export interface DayHours {
  /** HH:MM, or null on a day off, when nothing is late or early. */
  dueIn: string | null;
  dueOut: string | null;
  grace: number;
}

/** Late from the start of work once the grace is over, unless a meeting covered the morning, and early before its end. */
export function lateAndEarly(h: DayHours, checkIn: string | null, checkOut: string | null, excused: boolean): { late: number; early: number } {
  const late = h.dueIn && checkIn && !excused ? minutesOf(checkIn) - minutesOf(h.dueIn) : 0;
  const early = h.dueOut && checkOut ? minutesOf(h.dueOut) - minutesOf(checkOut) : 0;
  return { late: late > h.grace ? late : 0, early: Math.max(0, early) };
}

/** A point typed or pasted as "30.0444, 31.2357", the way Google Maps copies it. */
export function parsePoint(s: string): { lat: number; lng: number } | null {
  const m = /^\s*(-?\d{1,3}(?:\.\d+)?)\s*[,،\s]\s*(-?\d{1,3}(?:\.\d+)?)\s*$/.exec(s);
  if (!m) return null;
  const [lat, lng] = [Number(m[1]), Number(m[2])];
  return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null;
}

export interface CheckInput {
  lat: number;
  lng: number;
  /** The phone's own estimate of its error, in meters. */
  accuracy: number;
  /** A mark kept in this browser, to notice one phone checking in for two people. */
  device?: string;
}

export interface ClientMeeting {
  leadId: string;
  client: string;
  at: string;
}

export interface AttendanceDay {
  day: string;
  state: AttendanceState;
  holiday: string | null;
  dueIn: string | null;
  dueOut: string | null;
  checkIn: string | null;
  checkOut: string | null;
  inAt: CheckPlace | null;
  outAt: CheckPlace | null;
  late: number;
  early: number;
  /** The client meeting that let them check in away, or covered the morning. */
  meeting: ClientMeeting | null;
  fix: { by: string; reason: string } | null;
  /** The approved leave, or the permission of some hours that moved the times of the day. */
  leave: LeaveKind | null;
}

/** What only HR and the CEO see about a day. */
export interface AttendanceProof {
  office: string | null;
  /** Where they were, when it was not an office. */
  in: { lat: number; lng: number } | null;
  out: { lat: number; lng: number } | null;
  /** Others who checked in from the same phone that day. */
  sharedWith: string[];
}

export interface AttendanceRow extends AttendanceDay {
  employeeId: string;
  name: string;
  jobTitle: string | null;
  unit: string | null;
  /** The reader's own day, which someone else has to correct. */
  mine: boolean;
  proof: AttendanceProof | null;
}

export interface AttendanceBoard {
  /** False until HR has set the hours and an office. */
  ready: boolean;
  day: string;
  holiday: string | null;
  workday: boolean;
  items: AttendanceRow[];
}

export interface AttendanceSums {
  present: number;
  absent: number;
  leave: number;
  lateDays: number;
  lateMinutes: number;
  earlyMinutes: number;
}

export interface AttendanceMonth {
  ready: boolean;
  /** YYYY-MM */
  month: string;
  days: AttendanceDay[];
  sums: AttendanceSums;
  fixes: AttendanceFix[];
}

export interface AttendanceToday {
  ready: boolean;
  day: AttendanceDay;
  /** A client meeting outside the office today, which lets them check in and out from anywhere. */
  away: ClientMeeting | null;
  /** They are asked to check in or out now. */
  due: 'IN' | 'OUT' | null;
  /** Their first day, while it has not come yet. */
  startsOn: string | null;
}

export type FixStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';

export interface FixInput {
  day: string;
  /** HH:MM */
  checkIn: string | null;
  checkOut: string | null;
  reason: string;
}

/** HR's own correction says what the day was. */
export interface DayFixInput extends Omit<FixInput, 'day'> {
  status: AttendanceStatus;
}

export interface AttendanceFix extends FixInput {
  id: string;
  employeeId: string;
  name: string;
  status: FixStatus;
  askedBy: PersonRef;
  askedAt: string;
  decidedBy: PersonRef | null;
  note: string | null;
}

export interface WorkPlace {
  id: string;
  name: string;
  lat: number;
  lng: number;
  radius: number;
}
export type WorkPlaceInput = Omit<WorkPlace, 'id'>;

export interface AttendanceRules {
  /** 0 is Sunday, as in Date.getDay(). */
  workDays: number[];
  startsAt: string;
  endsAt: string;
  grace: number;
  /** Nobody is late or absent before this day. */
  since: string;
}

export interface Holiday {
  day: string;
  name: string;
}

export interface AttendanceSetup {
  rules: AttendanceRules | null;
  places: WorkPlace[];
  holidays: Holiday[];
}

/** Someone's own hours, when they are not the company's. */
export interface OwnHours {
  startsAt: string | null;
  endsAt: string | null;
  /** False for people who never check in, such as the general manager. */
  checksIn: boolean;
}

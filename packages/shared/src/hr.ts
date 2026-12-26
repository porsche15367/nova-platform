import { ATTENDANCE_ERRORS, type OwnHours } from './attendance';
import type { PersonRef } from './api-types';
import { LEAVE_ERRORS } from './leave';
import { HIRING_ERRORS } from './hiring';
import { LEAVING_ERRORS } from './leaving';
import { PAYROLL_ERRORS } from './payroll';
import type { AuditType } from './audit';
import type { LetterKind } from './leaving';
import type { Role } from './roles';

export const CONTRACT_KINDS = ['PERMANENT', 'FIXED'] as const;
export type ContractKind = (typeof CONTRACT_KINDS)[number];

export const EMPLOYEE_PAPERS = ['ID', 'CONTRACT', 'CERTIFICATE', 'INSURANCE', 'MILITARY', 'CRIMINAL_RECORD', 'RESIGNATION', 'CV', 'OTHER'] as const;
export type EmployeePaper = (typeof EMPLOYEE_PAPERS)[number];
/** A contract's end is on the employee file, so its paper has no date of its own. */
export const PAPERS_THAT_EXPIRE: readonly EmployeePaper[] = ['ID', 'INSURANCE', 'MILITARY', 'CRIMINAL_RECORD', 'OTHER'];

export const SALARY_STATUSES = ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'] as const;
export type SalaryStatus = (typeof SALARY_STATUSES)[number];

/** What a complete file has. The list of files shows what is still missing. */
export const EMPLOYEE_GAPS = ['ID_NUMBER', 'PHONE', 'JOB', 'START', 'CONTRACT', 'SALARY', 'ID_PAPER', 'CONTRACT_PAPER'] as const;
export type EmployeeGap = (typeof EMPLOYEE_GAPS)[number];

export const EMPLOYEE_VIEWS = ['WORKING', 'INCOMPLETE', 'SALARY', 'LEFT'] as const;
export type EmployeeView = (typeof EMPLOYEE_VIEWS)[number];

/** HR hears about a date this many days before it, and again on the day. */
export const PAPER_AHEAD_DAYS = 30;
/** The longest trial period the labour law allows, in months. */
export const TRIAL_MONTHS = 3;

export const HR_ERRORS = [
  ...ATTENDANCE_ERRORS,
  ...LEAVE_ERRORS,
  ...PAYROLL_ERRORS,
  ...LEAVING_ERRORS,
  ...HIRING_ERRORS,
  'NO_FILE',
  'HAS_LEFT',
  'HAS_LOGIN',
  'LOGIN_ON',
  'ID_TAKEN',
  'ID_WRONG',
  'DATES',
  'TRIAL',
  'SALARY_WAITING',
  'SALARY_MOVED',
  'SALARY_DATE',
  'OWN_FILE',
  'IS_CEO',
] as const;
export type HrError = (typeof HR_ERRORS)[number];

/** The birth date inside an Egyptian national ID (century, YYMMDD, governorate, serial), or null when it is not a real one. */
export function nationalIdBirth(id: string): string | null {
  const m = /^([23])(\d{2})(\d{2})(\d{2})(\d{2})\d{5}$/.exec(id);
  if (!m) return null;
  const day = `${m[1] === '2' ? '19' : '20'}${m[2]}-${m[3]}-${m[4]}`;
  const d = new Date(`${day}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === day ? day : null;
}

/** A national ID of 14 digits, or a passport. Digits alone that are nearly 14 are a mistyped national ID. */
export function validIdNumber(id: string): boolean {
  if (/^\d{11,}$/.test(id)) return nationalIdBirth(id) !== null;
  return /^[A-Z0-9]{5,12}$/.test(id);
}

export interface EmployeeInput {
  name: string;
  nameAr?: string | null;
  phone?: string | null;
  idNumber?: string | null;
  address?: string | null;
  emergencyName?: string | null;
  emergencyPhone?: string | null;
  jobTitle?: string | null;
  startDate?: string | null;
  trialEnd?: string | null;
  contractKind?: ContractKind | null;
  contractEnd?: string | null;
  insuranceNumber?: string | null;
  bankName?: string | null;
  bankAccount?: string | null;
  /** What social insurance is counted on, in piasters a month, when it is not the salary. */
  insuredPay?: number | null;
}

/** What people keep up to date themselves. Their phone is on the profile. */
export type OwnFileInput = Pick<EmployeeInput, 'address' | 'emergencyName' | 'emergencyPhone'>;

export interface SalaryInput {
  /** In piasters, for a month. */
  salary: number;
  allowances: number;
  startsOn: string;
  reason?: string | null;
}

export interface SalaryItem {
  id: string;
  salary: number;
  allowances: number;
  startsOn: string;
  reason: string | null;
  status: SalaryStatus;
  askedBy: PersonRef;
  askedAt: string;
  decidedBy: PersonRef | null;
  decidedAt: string | null;
  note: string | null;
}

export interface EmployeePlace {
  role: Role;
  unit: string;
}

export interface EmployeeItem {
  id: string;
  number: number;
  name: string;
  nameAr: string | null;
  jobTitle: string | null;
  startDate: string | null;
  leftOn: string | null;
  userId: string | null;
  places: EmployeePlace[];
  gaps: EmployeeGap[];
  /** A salary is waiting for the CEO. */
  salaryWaiting: boolean;
}

export interface EmployeeDocument {
  id: string;
  kind: EmployeePaper;
  fileName: string;
  expiresOn: string | null;
  addedAt: string;
}

/** What an employee sees of their own file, and the start of what HR sees. */
export interface EmployeeFile extends Required<EmployeeInput> {
  id: string;
  number: number;
  birthDate: string | null;
  userId: string | null;
  leftOn: string | null;
  /** The salary that counts today, and an approved one that starts later. */
  salaryNow: SalaryItem | null;
  salaryNext: SalaryItem | null;
  documents: EmployeeDocument[];
}

export type EmployeeEventType =
  | 'FILE_ADDED'
  | 'FILE_CHANGED'
  | 'PAPER_ADDED'
  | 'PAPER_REMOVED'
  | 'SALARY_ASKED'
  | 'SALARY_SET'
  | 'SALARY_APPROVED'
  | 'SALARY_REJECTED'
  | 'SALARY_CANCELLED'
  | 'HOURS_CHANGED'
  | 'LEAVE_ADJUSTED'
  | 'LEAVE_DAYS_SET'
  | 'LEAVING_ASKED'
  | 'LEAVING_ACCEPTED'
  | 'LEAVING_REFUSED'
  | 'LEAVING_WITHDRAWN'
  | 'PROPERTY_GIVEN'
  | 'PROPERTY_BACK'
  | 'LETTER_GIVEN'
  | 'LEFT'
  | 'CAME_BACK';

export interface EmployeeEventData {
  /** Keys of EmployeeInput that changed, with what they were and are. */
  changes?: Array<{ field: keyof EmployeeInput; from: string | null; to: string | null }>;
  paper?: EmployeePaper;
  salary?: number;
  allowances?: number;
  day?: string;
  reason?: string | null;
  /** Their own hours, or null for the company's. */
  hours?: string | null;
  checksIn?: boolean;
  /** The property's name. */
  name?: string;
  letter?: LetterKind;
  /** Days of leave added or taken off, or the yearly number set. */
  days?: number | null;
}

/** A line of the file's history: a change to the file, or to the person's login and place in the org chart. */
export interface EmployeeEventItem {
  id: string;
  type: EmployeeEventType | AuditType;
  by: PersonRef | null;
  at: string;
  data: EmployeeEventData & { role?: Role; unit?: string; fromRole?: Role; fromUnit?: string };
}

export interface EmployeeDetail extends EmployeeFile {
  hours: OwnHours;
  email: string | null;
  loginOn: boolean;
  leftReason: string | null;
  places: EmployeePlace[];
  gaps: EmployeeGap[];
  salaries: SalaryItem[];
  history: EmployeeEventItem[];
}

export type EmployeeCounts = Record<EmployeeView, number>;

/** Someone who can be placed in the org chart, for whoever manages logins. No private details. */
export interface EmployeeChoice {
  id: string;
  name: string;
  jobTitle: string | null;
  /** Null until they get a login. */
  userId: string | null;
  loginOn: boolean;
  places: Array<EmployeePlace & { membershipId: string; orgUnitId: string }>;
}

import type { PersonRef } from './api-types';
import type { PaymentStatus } from './finance';

/** DRAFT is worked out again each time it is opened. Sending it to the CEO fixes its amounts. */
export const PAYROLL_STATUSES = ['DRAFT', 'PENDING', 'APPROVED'] as const;
export type PayrollStatus = (typeof PAYROLL_STATUSES)[number];

/** A payslip's lines in the order they are read: what adds up first, then what is taken off. */
export const PAY_LINES = [
  'SALARY',
  'ALLOWANCES',
  'LEAVE_DAYS',
  'COMMISSION',
  'BONUS',
  'OTHER_PAY',
  'CORRECTION',
  'ABSENCE',
  'UNPAID',
  'LATE',
  'PENALTY',
  'OTHER_CUT',
  'INSURANCE',
  'TAX',
  'FUND',
  'ADVANCE',
] as const;
export type PayLineKind = (typeof PAY_LINES)[number];
/** What HR adds by hand, with a reason. */
export const EXTRA_KINDS = ['BONUS', 'OTHER_PAY', 'PENALTY', 'OTHER_CUT'] as const;
export type ExtraKind = (typeof EXTRA_KINDS)[number];
export const takesOff = (k: ExtraKind) => k === 'PENALTY' || k === 'OTHER_CUT';

/** Egypt's figures for social insurance from a day on. Percentages in hundredths, money in piasters a month. */
export interface InsuranceLaw {
  from: string;
  min: number;
  max: number;
  employee: number;
  employer: number;
}
/** Law 148 of 2019: the limits go up every January, and the rates by 1 point in 2027. */
const INSURANCE: InsuranceLaw[] = [
  { from: '2027-01', min: 320_000, max: 1_930_000, employee: 1150, employer: 1925 },
  { from: '2026-01', min: 270_000, max: 1_670_000, employee: 1100, employer: 1875 },
];
export const insuranceLaw = (month: string): InsuranceLaw => INSURANCE.find((l) => l.from <= month) ?? INSURANCE[INSURANCE.length - 1];
/** The newest year the figures are known for. After it, HR is asked to enter the new ones. */
export const INSURANCE_KNOWN_YEAR = Number(INSURANCE[0].from.slice(0, 4));

/** Salary tax, law 91 of 2005 as changed by law 7 of 2024. A year, in piasters. */
export const TAX_EXEMPTION = 2_000_000;
const BRACKETS: Array<[upTo: number, rate: number]> = [
  [4_000_000, 0],
  [5_500_000, 1000],
  [7_000_000, 1500],
  [20_000_000, 2000],
  [40_000_000, 2250],
  [120_000_000, 2500],
  [Infinity, 2750],
];
/** Above each of these yearly incomes, one more of the lowest brackets is lost and the next rate starts from zero. */
const LOST_ABOVE = [60_000_000, 70_000_000, 80_000_000, 90_000_000, 120_000_000];

/** The tax on a year's income after insurance and the exemption, in piasters. */
export function yearlyTax(net: number): number {
  const income = Math.floor(Math.max(0, net - TAX_EXEMPTION) / 1000) * 1000;
  const lost = LOST_ABOVE.filter((x) => income > x).length;
  let [tax, from] = [0, 0];
  for (const [upTo, rate] of BRACKETS.slice(lost)) {
    if (income <= from) break;
    tax += ((Math.min(income, upTo) - from) * rate) / 10_000;
    from = upTo;
  }
  return Math.round(tax);
}

/**
 * This month's tax: what is due on the year so far, less what was already taken. Spreading the year this way means a month
 * with a big commission is not taxed as if every month were like it.
 */
export function monthlyTax(so_far: { months: number; net: number; tax: number }, net: number): number {
  const months = so_far.months + 1;
  const due = (yearlyTax(((so_far.net + net) * 12) / months) * months) / 12;
  return Math.max(0, Math.round(due) - so_far.tax);
}

/** The fund for martyrs' families, law 4 of 2021: 5 in 10,000 of the pay. */
export const FUND_RATE = 5;
/** Unpaid days and penalties are counted on a month of 30 days. */
export const PAY_DAYS = 30;
/** The labour law allows penalties of up to this many days a month. */
export const PENALTY_DAYS = 5;
/** And repayments of a loan up to this part of the pay, in hundredths of a percent. */
export const LOAN_PART = 1000;
export const ADVANCE_MONTHS_MAX = 24;

/** What the days of a period take off the pay. */
export interface TimeOff {
  absent: number;
  /** Unpaid parts of leave, in hundredths of a day. */
  unpaid: number;
  /** Late and early minutes. */
  minutes: number;
}
export interface TimeCut {
  absence: number;
  unpaid: number;
  late: number;
}
/** `free` minutes a month are forgiven, and null means late minutes cost nothing. Never more than `most`, the pay they are taken from. */
export function timeCut(t: TimeOff, monthly: number, dayMinutes: number, free: number | null, most: number): TimeCut {
  const day = monthly / PAY_DAYS;
  const minutes = free === null ? 0 : Math.max(0, t.minutes - free);
  let left = most;
  const take = (n: number) => {
    const cut = Math.min(left, Math.round(n));
    left -= cut;
    return cut;
  };
  return { unpaid: take((day * t.unpaid) / 100), absence: take(day * t.absent), late: take((day * minutes) / dayMinutes) };
}

/** What a payslip remembers about its days, to work them out again if they are corrected later. */
export interface SlipTime {
  /** The length of their working day and the forgiven minutes when it was sent. */
  dayMinutes: number;
  free: number | null;
  /** Salary and allowances less what the days took off, as this payslip paid them: its own month, and corrections of earlier ones. */
  earned: Record<string, number>;
}

export interface PayLine {
  kind: PayLineKind;
  /** Below zero when it is taken off. */
  amount: number;
  /** Days for ABSENCE and UNPAID, minutes for LATE. */
  count?: number;
  /** A bonus's reason, a commission's unit, or the month a correction is for. */
  note?: string;
  /** The extra, advance or approved commission behind it. */
  ref?: string;
}

export const PAY_METHODS = ['BANK', 'CASH'] as const;
export type PayMethod = (typeof PAY_METHODS)[number];

export interface Payslip {
  /** Null while the payroll is a draft. */
  id: string | null;
  employeeId: string;
  number: number;
  name: string;
  jobTitle: string | null;
  month: string;
  lines: PayLine[];
  /** What was earned before insurance, tax and advances. */
  gross: number;
  net: number;
  /** The company's own share of the insurance, on top of the pay. */
  companyInsurance: number;
  method: PayMethod;
  bankName: string | null;
  bankAccount: string | null;
  /** The day it was paid. */
  paidOn: string | null;
}

/** What someone should look at before the payroll is sent. NEGATIVE stops it. */
export const PAY_FLAGS = ['LAST_PAY', 'NO_SALARY', 'NOT_INSURED', 'NO_BANK', 'PENALTY_LIMIT', 'NEGATIVE', 'FIXES_WAITING', 'LEAVE_WAITING', 'LOGIN_OFF'] as const;
export type PayFlag = (typeof PAY_FLAGS)[number];

export interface PayrollRow extends Payslip {
  flags: PayFlag[];
  /** The reader's own pay, which someone else changes. */
  mine: boolean;
}

export interface PayrollTotals {
  people: number;
  gross: number;
  commission: number;
  insurance: number;
  companyInsurance: number;
  tax: number;
  fund: number;
  advances: number;
  net: number;
  bank: number;
  cash: number;
}

export interface PayrollMonthItem {
  month: string;
  /** Null before anything was prepared for it. */
  status: PayrollStatus | null;
  people: number;
  net: number;
  paid: boolean;
}

export interface Payroll {
  id: string | null;
  month: string;
  status: PayrollStatus;
  /** Attendance is counted for these days. What happens after them goes into the next payroll. */
  from: string;
  through: string;
  rows: PayrollRow[];
  totals: PayrollTotals;
  preparedBy: PersonRef | null;
  sentAt: string | null;
  decidedBy: PersonRef | null;
  decidedAt: string | null;
  /** Why it was sent back. */
  note: string | null;
  payments: Array<{ id: string; number: number; status: PaymentStatus; method: PayMethod; amount: number }>;
  entry: { id: string; number: number } | null;
  /** This reader is the one who approves payments today. */
  canDecide: boolean;
  /** Commission that waits for the CEO, and what was approved too late for this month. */
  commissionWaiting: number;
  commissionNext: number;
}

export interface PayrollSettings {
  /** The first month paid through Nova, YYYY-MM. */
  firstMonth: string;
  /** The day of the month salaries are paid. HR is reminded before it. */
  payDay: number;
  bankAccountId: string | null;
  cashAccountId: string | null;
  /** Minutes a month that are forgiven, or null when late minutes cost nothing. */
  freeMinutes: number | null;
  tax: boolean;
  insurance: boolean;
  /** The company's own figures, when they are not the ones Nova knows. */
  law: Omit<InsuranceLaw, 'from'> | null;
}
export interface PayrollSetup {
  settings: PayrollSettings | null;
  /** The insurance figures Nova knows for this month. */
  law: InsuranceLaw;
  accounts: Array<{ id: string; nameEn: string; nameAr: string; cashBox: boolean }>;
  /** Nothing was sent yet, so the first month can still change. */
  canChangeStart: boolean;
  /** Regular payments of salaries that stop when payroll starts, so nobody is paid twice. */
  regulars: Array<{ id: string; payee: string; memo: string }>;
}

export interface ExtraInput {
  employeeId: string;
  kind: ExtraKind;
  amount: number;
  reason: string;
}

export const ADVANCE_STATUSES = ['ASKED', 'AGREED', 'REJECTED', 'CANCELLED'] as const;
export type AdvanceStatus = (typeof ADVANCE_STATUSES)[number];
export interface AdvanceInput {
  amount: number;
  /** Taken off this many salaries. */
  months: number;
  reason: string;
}
export interface AdvanceItem extends AdvanceInput {
  id: string;
  employeeId: string;
  name: string;
  status: AdvanceStatus;
  askedAt: string;
  decidedBy: PersonRef | null;
  note: string | null;
  /** The payment that hands it over, once the accountant prepared it. */
  payment: { id: string; number: number; status: PaymentStatus; paidOn: string | null } | null;
  /** Still to be taken off salaries. Counts once it is paid. */
  left: number;
}

/** Commission of the sales team on its way into a salary. */
export interface CommissionApproval {
  id: string;
  person: PersonRef;
  unit: string;
  clientName: string;
  amount: number;
  approvedBy: PersonRef;
  approvedOn: string;
  /** The month whose salary it is paid with. */
  month: string;
}
export interface CommissionToApprove {
  /** The share's entry and its person: `entryId:userId`. */
  id: string;
  entryId: string;
  person: PersonRef;
  dealId: string;
  unit: string;
  clientName: string;
  percent: number;
  usual: number | null;
  /** The whole share, and the part of it the developer's money covers now. */
  amount: number;
  payable: number;
}
export interface CommissionApprovals {
  /** False until payroll is set up. The team is then paid from Accounting as before. */
  on: boolean;
  canApprove: boolean;
  waiting: CommissionToApprove[];
  approved: CommissionApproval[];
}

/** What an employee sees of their pay. */
export interface OwnPay {
  /** False until payroll is set up. */
  on: boolean;
  slips: Payslip[];
  advances: AdvanceItem[];
  commission: {
    /** Waits for the developer's money, for the CEO, and approved for the next salary. */
    developer: number;
    ceo: number;
    next: number;
    items: Array<{ unit: string; clientName: string; amount: number; state: 'DEVELOPER' | 'CEO' | 'NEXT'; month: string | null }>;
  };
}

export interface PayrollSendInput {
  /** What the sender saw. If it changed since, they look again first. */
  net: number;
  /** People without an approved salary are left out on purpose. */
  leaveOut?: boolean;
}

export const PAYROLL_ERRORS = [
  'PAY_NOT_SET',
  'PAY_ORDER',
  'PAY_EARLY',
  'PAY_MOVED',
  'PAY_EMPTY',
  'PAY_NEGATIVE',
  'PAY_ACCOUNT',
  'PAY_SELF',
  'PAY_APPROVER',
  'PAY_OWN',
  'PAY_CANCELLED',
  'PAY_PAID',
  'PAY_STARTED',
  'PAY_LEFT_OUT',
  'ADVANCE_WAITING',
  'ADVANCE_MOVED',
  'ADVANCE_PAID',
  'COMMISSION_MOVED',
  'COMMISSION_OWN',
] as const;
export type PayrollError = (typeof PAYROLL_ERRORS)[number];

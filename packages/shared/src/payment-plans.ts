import type { Words } from './alert-text';
import { fmtDay } from './format';
import type { DealKind, FinanceStatus } from './leads';

/** Where a deal's payment plan stands. MISSING and RETURNED wait for Operations, READY for the accountant's check. */
export const PLAN_STATUSES = ['MISSING', 'READY', 'CHECKED', 'RETURNED'] as const;
export type PlanStatus = (typeof PLAN_STATUSES)[number];

/** A plan covers up to 12 years of monthly payments and a few extra ones. */
export const PLAN_STEPS_MAX = 160;
export const PLAN_MONTHS_MAX = 240;
/** Percentages are kept in hundredths, so 5% is 500 and a whole plan is 10,000. */
export const PLAN_TOTAL = 10_000;

/** One payment the client makes: a share of the price, some months after the contract or on a fixed day. */
export interface PlanStep {
  percent: number;
  months: number | null;
  date: string | null;
}

/** A plan Operations set up for a project. Changing it affects new deals only. */
export interface PaymentPlanItem {
  id: string;
  projectId: string;
  name: string;
  active: boolean;
  steps: PlanStep[];
}

export interface PaymentPlanInput {
  name: string;
  active?: boolean;
  steps: PlanStep[];
}

/** What the salesman can pick for a unit. reserved is the plan of this client's reservation, kept unless they pick another. */
export interface PlanChoices {
  plans: PaymentPlanItem[];
  reserved: { name: string; contractDate: string } | null;
}

/** Sent with a deal. Left out by older apps: the deal is then saved without a plan and Operations adds it. */
export interface DealPlanChoice {
  planId?: string | null;
  contractDate?: string | null;
  /** The contract has a different plan: what it says, for Operations. */
  note?: string | null;
}

export interface DealInstallment {
  position: number;
  percent: number;
  /** Piasters. */
  amount: number;
  dueDate: string;
}

export interface DealPlanVersion {
  version: number;
  name: string;
  contractDate: string;
  reason: string | null;
  byName: string;
  at: string;
  checkedByName: string | null;
  checkedAt: string | null;
  steps: PlanStep[];
  installments: DealInstallment[];
}

export interface DealPlanDetail {
  dealId: string;
  kind: DealKind;
  clientName: string;
  salesmanName: string;
  unit: string;
  project: string | null;
  developer: string | null;
  /** Null for a unit that was typed in and has no project in Inventory. */
  projectId: string | null;
  /** Whole Egyptian pounds. */
  value: number;
  createdAt: string;
  financeStatus: FinanceStatus;
  status: PlanStatus;
  /** What the salesman or the accountant wrote for Operations. */
  note: string | null;
  /** Newest first; the first one is in force. */
  versions: DealPlanVersion[];
  contractPages: Array<{ id: string; pageNo: number }>;
  canEdit: boolean;
  canCheck: boolean;
}

export interface DealPlanInput {
  name: string;
  contractDate: string;
  steps: PlanStep[];
  /** Needed when the deal already has a plan. */
  reason?: string | null;
  /** The version on screen, 0 when there is none. */
  version: number;
}

/** A deal in the Payment plans list. It never shows commission. */
export interface DealPlanRow {
  dealId: string;
  kind: DealKind;
  clientName: string;
  salesmanName: string;
  unit: string;
  project: string | null;
  status: PlanStatus;
  note: string | null;
  createdAt: string;
}

/** 'YYYY-MM-DD' moved by n months; the 31st becomes the last day of a shorter month. */
export function addMonthsToDay(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number);
  const last = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + n, Math.min(d, last))).toISOString().slice(0, 10);
}

/** Why a plan can't be saved, as a key under `plans.err`; null when it is fine. */
export function planProblem(steps: PlanStep[]): 'none' | 'step' | 'total' | 'many' | null {
  if (!steps.length) return 'none';
  if (steps.length > PLAN_STEPS_MAX) return 'many';
  const good = (s: PlanStep) => Number.isInteger(s.percent) && s.percent > 0 && (s.months === null) !== (s.date === null) && (s.months === null || (Number.isInteger(s.months) && s.months >= 0 && s.months <= PLAN_MONTHS_MAX));
  if (!steps.every(good)) return 'step';
  return planTotal(steps) === PLAN_TOTAL ? null : 'total';
}

export const planTotal = (steps: PlanStep[]) => steps.reduce((n, s) => n + s.percent, 0);

/** Days and amounts for one deal, in due order. Rounding goes to the last payment, so they always add up to the price. */
export function planInstallments(value: number, contractDate: string, steps: PlanStep[]): DealInstallment[] {
  const total = value * 100;
  const due = steps
    .map((s) => ({ percent: s.percent, dueDate: s.date ?? addMonthsToDay(contractDate, s.months ?? 0) }))
    .sort((a, b) => (a.dueDate < b.dueDate ? -1 : a.dueDate > b.dueDate ? 1 : 0));
  let left = total;
  return due.map((s, k) => {
    // Split first: price times percent can pass what a number holds exactly.
    const amount = k === due.length - 1 ? left : Math.floor(total / PLAN_TOTAL) * s.percent + Math.round(((total % PLAN_TOTAL) * s.percent) / PLAN_TOTAL);
    left -= amount;
    return { position: k + 1, percent: s.percent, amount, dueDate: s.dueDate };
  });
}

/** A down payment, then equal payments: what most developers offer. The last one takes the rounding. */
export function evenPlan(down: number, count: number, every: number, first = every): PlanStep[] {
  const steps: PlanStep[] = down > 0 ? [{ percent: down, months: 0, date: null }] : [];
  const rest = PLAN_TOTAL - down;
  if (count < 1 || rest <= 0) return steps;
  const each = Math.floor(rest / count);
  for (let k = 0; k < count; k++) steps.push({ percent: k === count - 1 ? rest - each * (count - 1) : each, months: first + k * every, date: null });
  return steps;
}

/** 500 → "5", 321 → "3.21". */
export const fmtPercent = (p: number) => String(p / 100);

/** "3.21" → 321; null when it is not a percentage. Arabic digits work too. */
export function parsePercent(text: string): number | null {
  const s = text.replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/٫/g, '.').replace(/[%٪\s]/g, '');
  const m = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(s);
  if (!m) return null;
  const n = Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0'));
  return n > 0 && n <= PLAN_TOTAL ? n : null;
}

/** A plan in one line: "5% at contract, 5% after 12 months, 90% on 1 Jun 2030", or its ends when it is long. */
export function planSummary(i: Words, steps: PlanStep[]): string {
  const one = (s: PlanStep) =>
    s.date
      ? i.t('plans.onDay', { p: fmtPercent(s.percent), day: fmtDay(s.date, i.locale) })
      : s.months
        ? i.t('plans.afterMonths', { p: fmtPercent(s.percent), n: s.months })
        : i.t('plans.atContract', { p: fmtPercent(s.percent) });
  const sep = i.locale === 'ar' ? '، ' : ', ';
  if (steps.length <= 4) return steps.map(one).join(sep);
  return [one(steps[0]), i.t('plans.more', { n: steps.length - 2 }), one(steps[steps.length - 1])].join(sep);
}

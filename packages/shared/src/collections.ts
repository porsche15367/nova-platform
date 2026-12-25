import type { Words } from './alert-text';
import { fmtEgp } from './finance';
import { fmtDateTime, fmtDay } from './format';
import { fmtPercent, type DealInstallment, type PlanStatus } from './payment-plans';

/** Following what the client pays the developer, because that is what earns Nova its commission. */
export const COLLECT_VIEWS = ['now', 'later', 'plan'] as const;
/** now: due or its reminder has come. later: still ahead. plan: done deals whose plan isn't there or isn't checked. */
export type CollectView = (typeof COLLECT_VIEWS)[number];

/** A deal is followed until the client has paid this share of the price, in hundredths of a percent, unless the accountant changes it. */
export const FOLLOW_DEFAULT = 1_000;
/** Reminders ring at this hour, Cairo time. */
export const REMIND_HOUR = 10;
/** A reminder can be put off by a year at most. */
export const REMIND_MAX_MS = 366 * 86_400_000;
/** Days after which the salesman is told that their client is late. */
export const LATE_AFTER_DAYS = 7;

export const COLLECTION_EVENTS = ['PAYMENT_ADDED', 'PAYMENT_REMOVED', 'REMIND_AGAIN', 'FOLLOW_CHANGED'] as const;
export type CollectionEventType = (typeof COLLECTION_EVENTS)[number];

export interface CollectionItem {
  dealId: string;
  clientName: string;
  salesmanName: string;
  unit: string;
  project: string | null;
  developer: string | null;
  planStatus: PlanStatus;
  /** Piasters, like every amount here. */
  price: number;
  paid: number;
  /** What is left of the next installment, and its day. Null when the deal has no plan. */
  next: { amount: number; dueDate: string; daysLate: number } | null;
  /** The accountant's own reminder for that installment. */
  remind: { at: string; reason: string } | null;
}

export interface CollectionSummary {
  now: number;
  later: number;
  plan: number;
}

export interface ClientPayment {
  id: string;
  paidOn: string;
  amount: number;
  note: string | null;
  proofId: string;
  byName: string;
  createdAt: string;
  removed: { byName: string; reason: string; at: string } | null;
}

export interface CollectionEvent {
  id: number;
  type: CollectionEventType;
  byName: string;
  at: string;
  data: { amount?: number; date?: string; at?: string; dueDate?: string; reason?: string; percent?: number; was?: number };
}

export interface CollectionDetail extends CollectionItem {
  /** Followed until the client has paid this share. */
  followPercent: number;
  /** False once the client paid enough, or the deal was collected or cancelled. */
  open: boolean;
  installments: Array<DealInstallment & { paid: number }>;
  payments: ClientPayment[];
  history: CollectionEvent[];
}

/** Spreads what the client paid over the installments in order, so a part payment shows as one. */
export function spreadPaid<T extends { amount: number }>(installments: T[], paid: number): Array<T & { paid: number }> {
  let left = paid;
  return installments.map((x) => {
    const got = Math.min(left, x.amount);
    left -= got;
    return { ...x, paid: got };
  });
}

/** Where one installment stands on this day ('2027-01-31'). */
export function installmentState(x: { amount: number; paid: number; dueDate: string }, today: string): 'paid' | 'part' | 'late' | 'ahead' {
  if (x.paid >= x.amount) return 'paid';
  if (x.dueDate < today) return 'late';
  return x.paid ? 'part' : 'ahead';
}

/** How much of the price the client has paid, in hundredths of a percent, never rounded up. */
export const paidShare = (d: { paid: number; price: number }) => Math.floor((d.paid / d.price) * 10_000);

/** One line of a deal's collection history, in the reader's language. */
export function collectionEventText(i: Words, e: CollectionEvent): string {
  const d = e.data;
  return i.t(`collect.ev.${e.type}`, {
    amount: fmtEgp(d.amount ?? 0),
    date: d.date ? fmtDay(d.date, i.locale) : '',
    dueDate: d.dueDate ? fmtDay(d.dueDate, i.locale) : '',
    at: d.at ? fmtDateTime(d.at, i.locale) : '',
    reason: d.reason ?? '',
    percent: fmtPercent(d.percent ?? 0),
  });
}

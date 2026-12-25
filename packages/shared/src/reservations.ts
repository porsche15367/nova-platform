import type { DealKind, FinanceStatus } from './leads';

/** The salesman, the team leader and Finance hear about a reservation this many days before its last day. */
export const RESERVATION_WARN_DAYS = 2;
/** The furthest a reservation can be extended, counted from today. */
export const RESERVATION_MAX_DAYS = 180;

/** YYYY-MM-DD, n days later. */
export function dayAfter(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Whole days from one calendar day to another. */
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

export type ReservationState = 'RUNNING' | 'ENDING' | 'ENDED';

/** Where a live reservation stands today. Null for a done deal, one Finance cancelled or collected on, or one without a last day. */
export function reservationState(d: { kind: DealKind; financeStatus: FinanceStatus; expiresOn: string | null }, today: string): ReservationState | null {
  if (d.kind !== 'RESERVATION' || d.financeStatus === 'CANCELLED' || d.financeStatus === 'COLLECTED' || !d.expiresOn) return null;
  if (d.expiresOn < today) return 'ENDED';
  return daysBetween(today, d.expiresOn) <= RESERVATION_WARN_DAYS ? 'ENDING' : 'RUNNING';
}

/** A deal value further than this from the unit's list price has to be confirmed. */
export const DEAL_VALUE_WARN_PERCENT = 20;
/** The code the server refuses such a deal with until the request says confirmValue. */
export const VALUE_FAR = 'VALUE_FAR';

/**
 * How far a deal's value is from the list price, as a signed whole percent (-90: a zero too few), when it is far enough
 * to ask about. Null when it is close, or when the unit has no price.
 */
export function valueGap(value: number, listPrice: number | null | undefined): number | null {
  if (!listPrice || !(value > 0)) return null;
  const pct = ((value - listPrice) / listPrice) * 100;
  // Never rounded back to the limit itself: 20.3% off reads 21, not "20% off, which is allowed".
  return Math.abs(pct) > DEAL_VALUE_WARN_PERCENT ? Math.sign(pct) * Math.ceil(Math.abs(pct) - 1e-9) : null;
}

/** A reservation in force on a lead, for whoever may see the lead. */
export interface LeadReservation {
  dealId: string;
  unit: string;
  project: string | null;
  /** The last day it holds, YYYY-MM-DD. */
  expiresOn: string;
  /** Whether the reader may give it more time. */
  canExtend: boolean;
}

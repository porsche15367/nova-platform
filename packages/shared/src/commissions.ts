import type { PartShare, TeamMember } from './team-shares';

/** What developers owe Nova. Percentages are hundredths of a percent and amounts are piasters, as everywhere. */

/** One part of a commission: unlocked once the client has paid the developer this share of the price. */
export interface TermPart {
  clientPercent: number;
  /** Its share of the commission. The shares of one agreement add up to 10,000. */
  share: number;
  /** Days the developer then has to pay Nova. */
  days: number;
}

/** What a developer agreed to pay, for all their projects or for one. */
export interface TermsItem {
  id: string;
  developer: { id: string; name: string };
  project: { id: string; name: string } | null;
  rate: number;
  parts: TermPart[];
  updatedByName: string;
  updatedAt: string;
}
export interface TermsInput {
  developerId: string;
  projectId: string | null;
  rate: number;
  parts: TermPart[];
}
export const TERM_PARTS_MAX = 12;

/** WAITING: the client hasn't paid enough. READY: they have, and the accountant should record it. EARNED: in the books, owed until received. CLOSED: the deal was cancelled first. */
export type CommissionState = 'WAITING' | 'READY' | 'EARNED' | 'RECEIVED' | 'CLOSED';
export const COMMISSION_VIEWS = ['READY', 'OWED', 'WAITING', 'MISSING', 'SHARES', 'VAT'] as const;
/** VAT lists earned parts whose VAT isn't recorded. SHARES lists earned parts whose team share isn't recorded. MISSING lists deals with no commission set yet. The others list parts. */
export type CommissionView = (typeof COMMISSION_VIEWS)[number];

export interface CommissionPart {
  id: string;
  position: number;
  clientPercent: number;
  /** Nova's commission, before VAT. */
  amount: number;
  /** The VAT recorded on it, which the developer owes as well. */
  vat: number;
  /** The VAT still to record, at the rate in force on the day it was earned. */
  vatMissing: number;
  vatEntryId: string | null;
  days: number;
  state: CommissionState;
  /** The day the client reached the percentage, or the day it went in the books. */
  earnedOn: string | null;
  /** When the developer should have paid it. */
  dueDate: string | null;
  daysLate: number;
  received: number;
  /** Still to come, with its VAT once that is recorded. */
  left: number;
  /** Owed since before the books started, so it has no entry of its own. */
  opening: boolean;
  /** The entry that put it in the books. */
  entryId: string | null;
  /** "Ask again", for a part the developer is late on. */
  remind: { at: string; reason: string } | null;
  /** The team's share, once recorded. */
  share: PartShare | null;
}

export interface CommissionRow {
  dealId: string;
  clientName: string;
  unit: string;
  project: string | null;
  developer: string | null;
  /** Null for a deal with no commission set. */
  part: CommissionPart | null;
}

export interface CommissionSummary {
  owed: number;
  late: number;
  /** Parts the client has paid enough for, not in the books yet. */
  ready: number;
  missing: number;
  /** Earned parts whose team share isn't in the books. */
  shares: number;
  /** Earned parts whose VAT isn't in the books. */
  vat: number;
  /** People of the sales team who can be paid now. */
  payTeam: number;
  /** The balance of Owed by developers in the tree. */
  books: number;
}

export interface DeveloperOwed {
  /** Null when the deal names no developer. */
  developer: string | null;
  parts: number;
  owed: number;
  late: number;
  oldestDue: string;
}

export interface CommissionReceipt {
  id: string;
  date: string;
  amount: number;
  account: { nameEn: string; nameAr: string } | null;
  cheque: { id: string; number: string; waiting: boolean } | null;
  entry: { id: string; number: number } | null;
  /** Its entry was undone, or its cheque bounced. */
  undone: boolean;
}

export interface DealCommission {
  dealId: string;
  clientName: string;
  unit: string;
  project: string | null;
  developer: string | null;
  price: number;
  /** What the client has paid the developer. */
  clientPaid: number;
  cancelled: boolean;
  /** Null while no commission is set. */
  amount: number | null;
  parts: CommissionPart[];
  receipts: CommissionReceipt[];
  /** Who has a share of it. */
  team: TeamMember[];
  /** The agreement that applies to this deal, to start from. */
  terms: { rate: number; parts: TermPart[] } | null;
}

/** The parts not in the books yet. Parts already earned stay as they are. */
export interface CommissionInput {
  parts: Array<{ clientPercent: number; amount: number; days: number }>;
}

export interface ReceiptInput {
  payer: string;
  date: string;
  /** The cash or bank account it came into. Null for a cheque, or when all of it was held back as tax. */
  accountId: string | null;
  cheque?: { number: string; bank: string; dueDate: string } | null;
  /** The part of the total the developer held back as tax. */
  withheld: number;
  /** What it pays. The total is what was received and what was held back. */
  parts: Array<{ id: string; amount: number }>;
}

export interface ExpectedFilter {
  developer?: string;
  project?: string;
  teamId?: string;
}
/** A month such as 2027-02, LATE for a day that passed with no new one, or NO_PLAN when no payment plan says when. */
export interface ExpectedBucket {
  bucket: string;
  expected: number;
  /** The part of it that is already owed. */
  owed: number;
  /** The part of it from payment plans nobody has checked yet. */
  unchecked: number;
  parts: number;
}
/** When commission should reach Nova. The names are every one there is to filter by. */
export interface ExpectedCommission {
  buckets: ExpectedBucket[];
  developers: string[];
  projects: string[];
  teams: Array<{ id: string; name: string }>;
}
export interface ExpectedRow extends CommissionRow {
  part: CommissionPart;
  /** The day the money should arrive. */
  day: string | null;
  /** The installment that unlocks it. */
  clientDue: string | null;
  unchecked: boolean;
}

/** A commission split by its agreement. The last part takes the rounding, so the parts always add up. */
export function splitCommission(price: number, rate: number, parts: TermPart[]): Array<{ clientPercent: number; amount: number; days: number }> {
  const total = Math.round((price * rate) / 10_000);
  let left = total;
  return parts.map((p, n) => {
    const amount = n === parts.length - 1 ? left : Math.min(left, Math.round((total * p.share) / 10_000));
    left -= amount;
    return { clientPercent: p.clientPercent, amount, days: p.days };
  });
}

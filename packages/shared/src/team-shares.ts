import type { PaymentStatus } from './finance';
import type { Role } from './roles';

/** The team's share of Nova's commission. Percentages are hundredths of a percent of a part, and amounts are piasters. */

/** Who can have a share of a deal: whoever sold it, and those above them. */
export const SHARE_ROLES = ['SALESMAN', 'TEAM_LEADER', 'SALES_MANAGER', 'DIRECTOR', 'GM'] as const satisfies readonly Role[];
export type ShareRole = (typeof SHARE_ROLES)[number];

export type RateStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'REPLACED';

/** One change of a percentage: a role's default, a person's own, or a person's on one deal. */
export interface RateChange {
  id: string;
  role: ShareRole | null;
  person: { id: string; name: string } | null;
  deal: { id: string; unit: string; clientName: string } | null;
  /** Null takes a person's own percentage off, so the default counts again. */
  percent: number | null;
  /** What it was when this was asked for. */
  was: number | null;
  /** Counts for deals closed from this day. A change for one deal has none. */
  startsOn: string | null;
  reason: string;
  status: RateStatus;
  proposedByName: string;
  proposedAt: string;
  decidedByName: string | null;
  decidedAt: string | null;
}

export interface TeamRates {
  roles: Array<{ role: ShareRole; percent: number | null; startsOn: string | null }>;
  people: Array<{ id: string; name: string; percent: number; startsOn: string }>;
  pending: RateChange[];
  /** The latest decided changes, newest first. */
  history: RateChange[];
  /** Everyone who can be given their own percentage. */
  everyone: Array<{ id: string; name: string; role: ShareRole }>;
}

export interface RateInput {
  role?: ShareRole;
  userId?: string;
  /** With a person: for this deal only. */
  dealId?: string;
  percent: number | null;
  startsOn?: string;
  reason: string;
}

export interface TeamMember {
  userId: string;
  name: string;
  role: ShareRole;
  /** Null until the CEO sets one. Zero means no share. */
  percent: number | null;
  /** Where the percentage comes from. */
  from: 'DEAL' | 'PERSON' | 'ROLE' | null;
  /** The role's default, when this one differs from it. */
  usual: number | null;
}

/** The team's share of one part, once it is in the books. */
export interface PartShare {
  entryId: string;
  people: Array<{ userId: string; name: string; percent: number; amount: number }>;
  total: number;
}

/** Someone the company owes a share. */
export interface TeamOwed {
  id: string;
  name: string;
  /** Their shares, less what they were paid. */
  owed: number;
  /** What the developers' money already allows, less what is paid or in a payment on its way. */
  payable: number;
  /** In payments that wait for approval or to be paid. */
  waiting: number;
}

export interface TeamOwedList {
  people: TeamOwed[];
  /** What the account Owed to the sales team holds beyond these shares: from the opening balances, or entered by hand. */
  extra: number;
}

/** One person's share of one part, and how far it is paid. `id` is the entry that recorded it. */
export interface OwedShare {
  id: string;
  dealId: string;
  unit: string;
  project: string | null;
  developer: string | null;
  clientName: string;
  /** Which part of the deal's commission, from 0. */
  position: number;
  percent: number;
  /** The usual percentage of their role, when theirs differs. */
  usual: number | null;
  amount: number;
  paid: number;
  waiting: number;
  payable: number;
}

export interface TeamMemberOwed extends TeamOwed {
  /** Shares not fully paid, oldest first. */
  shares: OwedShare[];
  payments: Array<{ id: string; number: number; status: PaymentStatus; paidOn: string | null; amount: number }>;
}

/** A share inside a payment. */
export type PaidShare = Pick<OwedShare, 'id' | 'dealId' | 'unit' | 'clientName' | 'position' | 'percent' | 'usual' | 'amount'> & { paying: number };

/** A member's amount of a part. */
export const shareOf = (amount: number, percent: number) => Math.round((amount * percent) / 10_000);

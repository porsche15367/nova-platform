import type { PropertyItem } from './inventory';

/** Who sent a client to the company: one of its clients, someone who works there, or somebody else. */
export const REFERRER_KINDS = ['CLIENT', 'EMPLOYEE', 'OTHER'] as const;
export type ReferrerKind = (typeof REFERRER_KINDS)[number];

/** Who may set or correct it: whoever adds leads, and those who may correct a lead's campaign. */
export const REFERRAL_EDITORS = ['CEO', 'GM', 'OPERATIONS', 'ADMIN'] as const;

/** CLIENT is found by phone, EMPLOYEE by id, OTHER is just a name. */
export type ReferrerInput = { kind: 'CLIENT'; phone: string } | { kind: 'EMPLOYEE'; userId: string } | { kind: 'OTHER'; name: string };

export interface Referrer {
  kind: ReferrerKind;
  /** The client's or employee's id. Null for somebody else. */
  id: string | null;
  name: string;
  /** Clients only. */
  phone: string | null;
}

/** An available unit that suits what a client asked for, and why. */
export interface UnitMatch extends PropertyItem {
  sameProject: boolean;
  sameDeveloper: boolean;
  /** Null when the lead or the unit doesn't say. */
  sameRooms: boolean | null;
  /** Null when the lead has no budget. OVER and UNDER are close to it, never far off. */
  budget: 'IN' | 'OVER' | 'UNDER' | null;
}

export interface UnitMatches {
  items: UnitMatch[];
  /** How many units match in all. */
  total: number;
  /** The lead doesn't say what the client wants, so there is nothing to match on. */
  noDetails: boolean;
}

/** Units up to this far outside the budget are still offered, after those inside it. */
export const MATCH_BUDGET_SLACK_PERCENT = 10;

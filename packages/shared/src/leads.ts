/** The 7 outcomes a salesman records on a lead. Same names on buttons, badges, filters and reports. */
export const LEAD_ACTIONS = [
  'CALL_BACK',
  'INTERESTED',
  'MEETING',
  'NOT_INTERESTED',
  'NOT_REACHABLE',
  'RESERVATION',
  'DONE_DEAL',
] as const;
export type LeadAction = (typeof LEAD_ACTIONS)[number];

/** Actions that create a deal and need the first 5 pages of the developer contract. */
export const DEAL_ACTIONS: readonly LeadAction[] = ['RESERVATION', 'DONE_DEAL'];
export const CONTRACT_PAGES_REQUIRED = 5;

/** Outcomes that can be recycled to another salesman. */
export const RECYCLABLE_STATUSES: readonly LeadStatus[] = ['NOT_INTERESTED', 'NOT_REACHABLE'];

export const LEAD_STATUSES = ['NEW', ...LEAD_ACTIONS] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];

/** Where a lead sits in the chain: Operations, then a sales manager, a team leader, a salesman. */
export const LEAD_STAGES = ['OPERATIONS', 'SALES_MANAGER', 'TEAM_LEADER', 'SALESMAN'] as const;
export type LeadStage = (typeof LEAD_STAGES)[number];

/** Fresh leads come from marketing and are timed. Cold calls are untimed unless settings say otherwise. */
export const LEAD_KINDS = ['FRESH', 'COLD'] as const;
export type LeadKind = (typeof LEAD_KINDS)[number];

export const LEAD_SOURCES = ['FACEBOOK', 'INSTAGRAM', 'WEBSITE', 'HOTLINE', 'REFERRAL', 'EVENT', 'OTHER'] as const;
export type LeadSource = (typeof LEAD_SOURCES)[number];

export const PROPERTY_TYPES = [
  'APARTMENT',
  'VILLA',
  'DUPLEX',
  'TOWNHOUSE',
  'TWIN_HOUSE',
  'CHALET',
  'OFFICE',
  'RETAIL',
  'CLINIC',
  'OTHER',
] as const;
export type PropertyType = (typeof PROPERTY_TYPES)[number];

export const ASSIGNMENT_MODES = ['ROUTE', 'MOVE', 'AUTO_SWITCH', 'RECYCLE'] as const;
export type AssignmentMode = (typeof ASSIGNMENT_MODES)[number];

/** Every entry in a lead's append-only history. */
export const LEAD_EVENT_TYPES = [
  'CREATED',
  'ASSIGNED',
  'MOVED',
  'AUTO_SWITCHED',
  'AUTO_SWITCH_FAILED',
  'RECYCLED',
  'ACTION',
  'CLOCK_EXPIRED',
  'CALLBACK_DUE',
  'CALLBACK_MISSED',
  'DEAL_CREATED',
  'NOTE',
  /** An inventory editor moved the deal's unit off Reserved or Sold by hand while the deal was still live. */
  'UNIT_RELEASED',
] as const;
export type LeadEventType = (typeof LEAD_EVENT_TYPES)[number];

export const DEAL_KINDS = ['RESERVATION', 'DONE_DEAL'] as const;
export type DealKind = (typeof DEAL_KINDS)[number];

export const FINANCE_STATUSES = ['SENT_TO_FINANCE', 'IN_REVIEW', 'COLLECTED', 'CANCELLED'] as const;
export type FinanceStatus = (typeof FINANCE_STATUSES)[number];

/** Normalise an Egyptian or international phone number so one client can't be created twice. */
export function normalizePhone(input: string): string {
  const arabicDigits = '٠١٢٣٤٥٦٧٨٩';
  let s = input.trim().replace(/[٠-٩]/g, (d) => String(arabicDigits.indexOf(d)));
  const plus = s.startsWith('+') || s.startsWith('00');
  s = s.replace(/\D/g, '');
  if (s.startsWith('00')) s = s.slice(2);
  // Local Egyptian mobile (01xxxxxxxxx) -> 201xxxxxxxxx
  if (!plus && s.length === 11 && s.startsWith('01')) s = '2' + s;
  // The same number after Excel stored it as a number and dropped the leading 0 (1xxxxxxxxx)
  else if (!plus && s.length === 10 && s.startsWith('1')) s = '20' + s;
  return s;
}

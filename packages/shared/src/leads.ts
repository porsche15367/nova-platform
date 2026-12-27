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
/** What can be recorded now. A client who bought can only buy again, until Finance cancels the deal. */
export const actionsFor = (lead: { status: LeadStatus }): readonly LeadAction[] => (lead.status === 'DONE_DEAL' ? DEAL_ACTIONS : LEAD_ACTIONS);
export const CONTRACT_PAGES_REQUIRED = 5;

/** Outcomes that can be recycled to another salesman. */
export const RECYCLABLE_STATUSES: readonly LeadStatus[] = ['NOT_INTERESTED', 'NOT_REACHABLE'];

export const LEAD_STATUSES = ['NEW', ...LEAD_ACTIONS] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];

/** Where a meeting with a client takes place. */
export const MEETING_PLACES = ['OFFICE', 'SITE', 'ONLINE'] as const;
export type MeetingPlace = (typeof MEETING_PLACES)[number];

/** What came of a booked meeting. Asked with the next outcome, once the meeting's time has passed. */
export const MEETING_RESULTS = ['HELD', 'NO_SHOW'] as const;
export type MeetingResult = (typeof MEETING_RESULTS)[number];

/** The salesman is reminded this long before a meeting, so there is time to get there. */
export const MEETING_REMIND_MINUTES = 60;
/** With nothing recorded this long after the meeting's start, the salesman and the managers are told. */
export const MEETING_MISS_MINUTES = 120;

/** When to remind about a meeting: an hour before, or at its time when it is booked for sooner than that. */
export function meetingRemindAt(meetingAt: Date, now: Date = new Date()): Date {
  const early = new Date(meetingAt.getTime() - MEETING_REMIND_MINUTES * 60_000);
  return early.getTime() > now.getTime() ? early : meetingAt;
}

/** Whether the next outcome must say what came of the booked meeting. The apps and the server share this rule. */
export function meetingResultNeeded(lead: { status: LeadStatus; meetingAt: string | Date | null }, now: Date = new Date()): boolean {
  return lead.status === 'MEETING' && !!lead.meetingAt && new Date(lead.meetingAt).getTime() <= now.getTime();
}

/** Why a client isn't interested. Required with Not interested; Other needs a note. */
export const LOST_REASONS = [
  'PRICE',
  'PAYMENT_PLAN',
  'LOCATION',
  'UNIT_TYPE',
  'DELIVERY_DATE',
  'BOUGHT_ELSEWHERE',
  'NOT_LOOKING',
  'WRONG_NUMBER',
  'OTHER',
] as const;
export type LostReason = (typeof LOST_REASONS)[number];

/** After this many Not reachable attempts in a row, the lead is offered to its managers for recycling. */
export const NOT_REACHABLE_LIMIT = 3;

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
  'MEETING_DUE',
  'MEETING_MISSED',
  /** Someone corrected which campaign brought the lead in. */
  'CAMPAIGN_CHANGED',
  /** Someone with the right gave a reservation more time. */
  'RESERVATION_EXTENDED',
  /** The reservation's last day passed without a done deal. */
  'RESERVATION_ENDED',
  /** Someone set or corrected who referred the client. */
  'REFERRAL_CHANGED',
  /** Finance cancelled the deal, with the reason. */
  'DEAL_CANCELLED',
  /** Finance brought a cancelled deal back. */
  'DEAL_RESTORED',
  /** Whoever had it stopped working these leads and nobody in the team could take it. */
  'BACK_TO_OPERATIONS',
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

import type { DealPlanChoice, PlanStatus } from './payment-plans';
import type {
  AssignmentMode,
  DealKind,
  FinanceStatus,
  LeadAction,
  LeadEventType,
  LeadKind,
  LeadSource,
  LeadStage,
  LeadStatus,
  LostReason,
  MeetingPlace,
  MeetingResult,
  PropertyType,
} from './leads';
import type { GroupRole, OrgUnitKind, Role } from './roles';
import type { CompanyRules } from './settings';
import type { LeadReservation } from './reservations';
import type { Referrer, ReferrerInput } from './referrals';
import type { PerformanceCounts, Target } from './performance';

export interface Me {
  id: string;
  name: string;
  email: string;
  locale: 'en' | 'ar';
  theme: 'light' | 'dark' | 'system';
  groupRole: GroupRole | null;
  activeCompanyId: string | null;
  /** The active company and the modules it runs here (e.g. ['brokerage']). Empty for a company not on the platform yet. */
  activeCompany: { id: string; name: string; modules: string[] } | null;
  memberships: Array<{
    id: string;
    companyId: string;
    companyName: string;
    orgUnitId: string;
    orgUnitName: string;
    role: Role;
  }>;
}

export interface PersonRef {
  id: string;
  name: string;
}

export interface LeadSummary {
  id: string;
  kind: LeadKind;
  status: LeadStatus;
  stage: LeadStage;
  client: { id: string; name: string; phone: string };
  propertyType: PropertyType | null;
  rooms: number | null;
  bathrooms: number | null;
  budgetMin: number | null;
  budgetMax: number | null;
  source: LeadSource;
  project: string | null;
  developer: string | null;
  note: string | null;
  holder: PersonRef | null;
  salesManager: PersonRef | null;
  teamLeader: PersonRef | null;
  salesman: PersonRef | null;
  team: PersonRef | null;
  assignedAt: string | null;
  clockDeadline: string | null;
  clockExpiredAt: string | null;
  callbackAt: string | null;
  /** The booked meeting, while Meeting is the latest outcome. */
  meetingAt: string | null;
  meetingPlace: MeetingPlace | null;
  /** Why the client isn't interested, while Not interested is the latest outcome. */
  lostReason: LostReason | null;
  /** Not reachable in a row, by the salesman who holds it now. */
  notReachableCount: number;
  /** The campaign that brought the lead in. Left out for salesmen, who never see it. */
  campaign?: { id: string; name: string } | null;
  lastActionAt: string | null;
  createdAt: string;
}

/** When a salesman's lead reached them, for the My leads filter. Days are in the business time zone. */
export const ASSIGNED_WINDOWS = ['TODAY', 'WEEK', 'OLDER'] as const;
export type AssignedWindow = (typeof ASSIGNED_WINDOWS)[number];

/** Booked meetings by when they are. LATE: past their time with nothing recorded yet. */
export const MEETING_WINDOWS = ['TODAY', 'UPCOMING', 'LATE'] as const;
export type MeetingWindow = (typeof MEETING_WINDOWS)[number];
export type MeetingCounts = Record<MeetingWindow, number>;

/** Search and Filters on My leads. The counts and the list both apply them. */
export type MyLeadFilters = {
  q?: string;
  propertyType?: PropertyType;
  source?: LeadSource;
  assigned?: AssignedWindow;
};

export interface MyLeadCountBlock {
  /** Everything but Not interested and Done deal. */
  open: number;
  /** Not interested and Done deal. */
  closed: number;
  /** On the clock (running or run out), or a callback that is due. */
  needsAction: number;
  byStatus: Record<LeadStatus, number>;
}

/** The salesman's own leads, counted. fresh, cold and callbacks ignore the filters, for the menu badges. */
export interface MyLeadCounts {
  fresh: number;
  cold: number;
  callbacks: number;
  /** Booked meetings that are today or earlier, with nothing recorded since. */
  meetings: number;
  needsAction: number;
  ALL: MyLeadCountBlock;
  FRESH: MyLeadCountBlock;
  COLD: MyLeadCountBlock;
}

export interface LeadEvent {
  id: string;
  type: LeadEventType;
  actor: PersonRef | null;
  data: Record<string, unknown>;
  createdAt: string;
}

export interface LeadDetail extends LeadSummary {
  /** Only for roles allowed to see history. Salesmen get their own last action only. */
  history: LeadEvent[] | null;
  /** The newest page of history comes with the lead; pass this to /leads/:id/history for older events. */
  historyOlder?: string | null;
  lastOwnAction: { action: LeadAction; note: string | null; lostReason: LostReason | null; createdAt: string } | null;
  otherRequests: Array<{ id: string; propertyType: PropertyType | null; status: LeadStatus; holder: PersonRef | null }>;
  /** The reservations in force on this lead, the first to end on top. */
  reservations: LeadReservation[];
  /** Who referred the client. Left out for salesmen, as the referrer may be a client who isn't theirs. */
  referrer?: Referrer | null;
}

/** One day of callbacks and meetings, in the order they come. */
export interface Agenda {
  /** YYYY-MM-DD in the business time zone, as are all the days here. */
  day: string;
  today: string;
  /** Today only: callbacks and meetings whose time has passed with nothing recorded since. */
  late: LeadSummary[];
  items: LeadSummary[];
  /** How many there are in all, when the lists above were cut short. */
  lateTotal: number;
  total: number;
  /** The next seven days, for the day picker. Today counts the late ones too. */
  days: Array<{ day: string; n: number }>;
}

export interface DuplicateCheck {
  client: { id: string; name: string; phone: string } | null;
  /** All of this client's requests, newest first, with who handles each. */
  requests: Array<{
    id: string;
    propertyType: PropertyType | null;
    project: string | null;
    status: LeadStatus;
    salesman: PersonRef | null;
    team: PersonRef | null;
    salesManager: PersonRef | null;
  }>;
}

export interface CreateLeadInput {
  phone: string;
  clientName: string;
  kind?: LeadKind;
  /** Required for a fresh lead, optional for a cold call. The lead takes its source from it. */
  campaignId?: string | null;
  /** The campaign by name, from an Excel import. */
  campaign?: string | null;
  /** Only needed without a campaign. */
  source?: LeadSource;
  propertyType?: PropertyType | null;
  rooms?: number | null;
  bathrooms?: number | null;
  project?: string | null;
  developer?: string | null;
  budgetMin?: number | null;
  budgetMax?: number | null;
  note?: string | null;
  /** Who referred the client. */
  referrer?: ReferrerInput | null;
  /** The same from a sheet: a client's phone, an employee's name, or any other name. */
  referredBy?: string | null;
  /** Send straight to the salesman who already handles this client. */
  sendToSalesmanId?: string | null;
}

export interface RecordActionInput {
  action: LeadAction;
  note?: string | null;
  callbackAt?: string | null;
  /** Required with Meeting. */
  meetingAt?: string | null;
  meetingPlace?: MeetingPlace | null;
  /** Required once a booked meeting's time has passed: did it take place? */
  meetingResult?: MeetingResult | null;
  /** Required with Not interested. */
  lostReason?: LostReason | null;
  /** A deal names its unit by picking it from Inventory (propertyId), which also fills in the unit code, project and developer. */
  deal?: { propertyId?: string | null; unit?: string | null; value: number; /** The value is far from the list price and the person said it is right. */ confirmValue?: boolean; project?: string | null; developer?: string | null; plan?: DealPlanChoice | null } | null;
  contractAttachmentIds?: string[];
}

export interface AssignInput {
  toUserId: string;
  reason?: string | null;
}

export interface NotificationItem {
  id: string;
  type: 'LEAD_ASSIGNED' | 'CLOCK_EXPIRED' | 'AUTO_SWITCHED' | 'CALLBACK_DUE' | 'DEAL_CREATED' | 'LEAD_MOVED' | 'AUTO_SWITCH_FAILED' | 'CALLBACK_MISSED' | 'MEETING_DUE' | 'MEETING_MISSED' | 'NOT_REACHABLE_LIMIT' | 'LEADS_HANDED_MANY' | 'UNIT_RELEASED' | 'DEAL_CANCELLED' | 'DEAL_RESTORED' | 'LEADS_LEFT' | 'APPROVER_MISSING' | 'MONTH_REOPENED' | 'RESERVATION_ENDING' | 'RESERVATION_ENDED' | 'PAYMENT_TO_APPROVE' | 'PAYMENT_APPROVED' | 'PAYMENT_REJECTED' | 'APPROVAL_HANDED' | 'PLAN_NEEDED' | 'PLAN_RETURNED' | 'PLAN_READY' | 'RATE_TO_APPROVE' | 'RATE_APPROVED' | 'RATE_REJECTED' | 'COMMISSION_DUE' | 'COMMISSION_READY' | 'COMMISSION_MANY' | 'COLLECT_DUE' | 'CHEQUE_IN_DUE' | 'CHEQUE_OUT_DUE' | 'CHEQUE_MANY' | 'STAFF_CASH_DUE' | 'REGULAR_DUE' | 'MONTH_SUMMARY' | 'BANK_CHECK' | 'COLLECT_MANY' | 'CLIENT_LATE' | 'SALARY_ASKED' | 'SALARY_APPROVED' | 'SALARY_REJECTED' | 'CONTRACT_ENDING' | 'TRIAL_ENDING' | 'PAPER_ENDING'
  | 'CHECK_IN_REMINDER'
  | 'CHECK_OUT_REMINDER'
  | 'FIX_ASKED'
  | 'FIX_APPROVED'
  | 'FIX_REJECTED'
  | 'ATTENDANCE_CHANGED'
  | 'EMPLOYEE_JOINED'
  | 'STAFF_MOVED'
  | 'STAFF_OFF'
  | 'RESIGNED'
  | 'RESIGNATION_WITHDRAWN'
  | 'RESIGNATION_ACCEPTED'
  | 'RESIGNATION_REFUSED'
  | 'LEAVING_SET'
  | 'LEAVING_DUE'
  | 'LETTER_ASKED'
  | 'LETTER_READY'
  | 'LETTER_REFUSED'
  | 'PROPERTY_GIVEN'
  | 'HIRE_ASKED'
  | 'HIRE_APPROVED'
  | 'HIRE_REFUSED'
  | 'CANDIDATE_SENT'
  | 'INTERVIEW_SET'
  | 'INTERVIEW_OFF'
  | 'INTERVIEW_SOON'
  | 'INTERVIEW_ANSWER'
  | 'INTERVIEW_ANSWERED'
  | 'OFFER_ASKED'
  | 'OFFER_APPROVED'
  | 'OFFER_REFUSED'
  | 'FRIEND_HIRED'
  | 'LEAVE_ASKED'
  | 'LEAVE_COVER'
  | 'REQUEST_WAITING'
  | 'LEAVE_APPROVED'
  | 'LEAVE_REJECTED'
  | 'LEAVE_CHANGED'
  | 'COMMISSION_APPROVED'
  | 'SHARE_TO_APPROVE'
  | 'PAYROLL_DUE'
  | 'PAYROLL_TO_APPROVE'
  | 'PAYROLL_APPROVED'
  | 'PAYROLL_REJECTED'
  | 'PAYROLL_TAKEN_BACK'
  | 'SALARY_PAID'
  | 'ADVANCE_ASKED'
  | 'ADVANCE_AGREED'
  | 'ADVANCE_REJECTED'
  | 'ADVANCE_TO_PAY';
  title: string;
  body: string;
  leadId: string | null;
  /** The lead's status now (lists only; live events leave it out), so a row can offer Recycle instead of Move. */
  leadStatus?: LeadStatus | null;
  data: Record<string, unknown>;
  /** Needs action now, and this reader works the lead (salesman, team leader or sales manager): ring and pop up. */
  urgent: boolean;
  readAt: string | null;
  createdAt: string;
  /** Sent with live events only, so a tab can tell whether it belongs to the company on screen. */
  companyId?: string;
}

/** The bell's two counts for the active company. Unseen: new since the bell or page was last opened. Unread: not opened yet. */
export interface NotificationState {
  unread: number;
  unseen: number;
}

export interface DealItem {
  id: string;
  kind: DealKind;
  leadId: string;
  client: { id: string; name: string; phone: string };
  salesman: PersonRef;
  team: PersonRef | null;
  unit: string;
  project: string | null;
  developer: string | null;
  value: number;
  /** The unit's list price when the deal was made. Null for a typed unit, and for deals made before it was kept. */
  listPrice: number | null;
  /** A reservation's last day, YYYY-MM-DD. */
  expiresOn: string | null;
  /** Whether the reader may give this reservation more time. */
  canExtend: boolean;
  financeStatus: FinanceStatus;
  planStatus: PlanStatus;
  contractPages: Array<{ id: string; pageNo: number; fileName: string }>;
  /** The reservations this done deal grew from. They are shown here instead of as deals of their own. */
  reservations: Array<{ id: string; value: number; createdAt: string; contractPages: Array<{ id: string; pageNo: number; fileName: string }> }>;
  createdAt: string;
  /** Inventory put this deal's unit back by hand while the deal was live. Finance should cancel or re-point the deal. */
  unitReleased: { by: string; at: string; reason: string } | null;
}

export interface PerformanceRow {
  id: string;
  name: string;
  kind: 'SALESMAN' | 'TEAM' | 'SALES_UNIT' | 'COMPANY';
  headcount: number;
  today: PerformanceCounts;
  week: PerformanceCounts;
  month: PerformanceCounts;
  target: Target;
  openFresh: number;
  overdue: number;
  avgResponseMinutes: number | null;
}

export interface Dashboard {
  scope: { kind: 'SALESMAN' | 'TEAM' | 'SALES_UNIT' | 'COMPANY' | 'GROUP'; id: string; name: string };
  totals: PerformanceRow;
  rows: PerformanceRow[];
  funnel: Record<LeadStatus, number>;
  bySource: Array<{ source: LeadSource; leads: number; interested: number; deals: number }>;
  overdueLeads: LeadSummary[];
  deals: { reservations: number; doneDeals: number; value: number };
}

/** One company on the CEO's Group page. */
export type GroupCompany = PerformanceRow & {
  deals: Dashboard['deals'];
  leadsThisMonth: number;
  /** The campaign whose leads of this month brought the most done deals. Null when none has yet. */
  bestCampaign: { id: string; name: string; doneDeals: number } | null;
};

export interface AssignableTarget {
  id: string;
  name: string;
  role: Role;
  teamName: string | null;
  openFresh: number;
  /** The last day of the leave they are on today. */
  awayUntil: string | null;
}

export interface OrgUnitItem {
  id: string;
  parentId: string | null;
  kind: OrgUnitKind;
  name: string;
}

export interface OrgTree {
  units: OrgUnitItem[];
  people: Array<{ membershipId: string; userId: string; name: string; email: string; role: Role; orgUnitId: string; isActive: boolean }>;
}

export interface CompanyItem {
  id: string;
  name: string;
  slug: string;
  modules: string[];
  sectorId: string | null;
  sectorName: string | null;
}

/** One person in the admin list for the active company. */
export interface PersonItem {
  userId: string;
  name: string;
  email: string;
  phone: string | null;
  isCeo: boolean;
  isActive: boolean;
  locked: boolean;
  lastLoginAt: string | null;
  openLeads: number;
  otherCompanies: string[];
  roles: Array<{ membershipId: string; role: Role; orgUnitId: string }>;
}

export interface NewPersonInput {
  /** Whose login it is, in a company that keeps employee files. The name and phone come from the file. */
  employeeId?: string;
  /** For a company without employee files. */
  name?: string;
  email: string;
  phone?: string | null;
  password: string;
  orgUnitId: string;
  role: Role;
  companyId?: string;
}

export type { CompanyRules, AssignmentMode };

/** Where a person sits in one company: their role, unit (with the units above it) and who they report to. */
export interface ProfilePlacement {
  companyId: string;
  companyName: string;
  role: Role;
  unitName: string;
  /** Unit names from the company down to this unit, e.g. Nova Real Estate Marketing › Sales › Unit 1 › Team 3. */
  unitPath: string[];
  reportsTo: (PersonRef & { role: Role | 'CEO' }) | null;
  since: string;
}

/** An employee's profile. Sign-in details are shown only to the person and to those who manage logins. */
export interface ProfileItem {
  userId: string;
  name: string;
  email: string;
  phone: string | null;
  isCeo: boolean;
  isSelf: boolean;
  memberSince: string;
  /** Only for the person themselves and for those who manage logins. */
  account: { isActive: boolean; lastLoginAt: string | null; locale: string } | null;
  placements: ProfilePlacement[];
  /** People who report to this person in the active company. */
  directReports: Array<PersonRef & { role: Role }>;
}

export interface ChangePasswordInput {
  currentPassword: string;
  newPassword: string;
}

/** One page of a list. Pass nextCursor back as `cursor` for the next page; null means this was the last. */
export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

/** Deals and Finance: numbered pages over a frozen set (created at or before asOf). */
export interface DealPage {
  items: DealItem[];
  page: number;
  limit: number;
  /** Pass back with every page of the same list, so pages don't shift as new deals arrive. */
  asOf: string;
  /** Only when asked for (total=true), once per filter change. */
  total: number | null;
  /** Deals created after asOf: "N new deals, refresh". */
  newer: number;
}

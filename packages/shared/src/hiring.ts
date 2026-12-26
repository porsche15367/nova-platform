import type { PersonRef } from './api-types';
import type { ContractKind } from './hr';

/** ASKED waits for the CEO. FILLED closes itself once everyone wanted was hired. */
export const OPENING_STATUSES = ['ASKED', 'OPEN', 'FILLED', 'CLOSED', 'REFUSED'] as const;
export type OpeningStatus = (typeof OPENING_STATUSES)[number];

export const CANDIDATE_SOURCES = ['EMPLOYEE', 'FACEBOOK', 'LINKEDIN', 'WUZZUF', 'WHATSAPP', 'WALK_IN', 'AGENCY', 'OTHER'] as const;
export type CandidateSource = (typeof CANDIDATE_SOURCES)[number];

/** Moved on by what happens: a booked interview, an offer, an answer. HR only ends it, or takes it up again. */
export const CANDIDATE_STAGES = ['NEW', 'INTERVIEW', 'OFFER', 'HIRED', 'REJECTED', 'WITHDREW'] as const;
export type CandidateStage = (typeof CANDIDATE_STAGES)[number];
export const LIVE_STAGES: readonly CandidateStage[] = ['NEW', 'INTERVIEW', 'OFFER'];

export const VERDICTS = ['YES', 'MAYBE', 'NO'] as const;
export type Verdict = (typeof VERDICTS)[number];

export const OFFER_STATUSES = ['PENDING', 'APPROVED', 'REFUSED', 'ACCEPTED', 'DECLINED', 'CANCELLED'] as const;
export type OfferStatus = (typeof OFFER_STATUSES)[number];

export const OPENING_MAX = 50;
/** An interview can't be booked this close to another one, or to a client meeting. */
export const INTERVIEW_GAP_MINUTES = 60;
/** The interviewer is reminded this long before. */
export const INTERVIEW_REMIND_MINUTES = 60;
/** And asked for an answer this long after, when they gave none. */
export const INTERVIEW_ANSWER_MINUTES = 120;

export interface OpeningInput {
  title: string;
  orgUnitId?: string | null;
  wanted: number;
  reason: string;
  /** The salary HR and the CEO have in mind, in piasters a month. */
  salaryFrom?: number | null;
  salaryTo?: number | null;
}
export interface Opening {
  id: string;
  title: string;
  unit: string | null;
  wanted: number;
  reason: string;
  status: OpeningStatus;
  askedBy: PersonRef;
  askedAt: string;
  note: string | null;
  /** Null for managers, who see how far it is but not what it pays. */
  salaryFrom: number | null;
  salaryTo: number | null;
  stages: Record<CandidateStage, number>;
}
export interface HiringBoard {
  openings: Opening[];
  /** Offers waiting for the CEO. */
  offers: Array<{ candidateId: string; name: string; title: string; salary: number; allowances: number; askedBy: PersonRef }>;
  units: Array<{ id: string; name: string }>;
}

export interface CandidateInput {
  name: string;
  phone: string;
  email?: string | null;
  source: CandidateSource;
  /** What they ask for a month, in piasters. */
  expects?: number | null;
}
export interface CandidateItem {
  id: string;
  name: string;
  phone: string;
  source: CandidateSource;
  referredBy: PersonRef | null;
  stage: CandidateStage;
  hasCv: boolean;
  addedAt: string;
  /** The next interview, or the last one held. */
  interviewAt: string | null;
  verdicts: Verdict[];
}
export interface OpeningDetail extends Opening {
  candidates: CandidateItem[];
}

export interface InterviewInput {
  interviewerId: string;
  at: string;
  place: string;
}
export interface InterviewItem {
  id: string;
  interviewer: PersonRef;
  at: string;
  place: string;
  cancelled: boolean;
  verdict: Verdict | null;
  feedback: string | null;
}
export interface OfferInput {
  jobTitle: string;
  salary: number;
  allowances: number;
  startsOn: string;
  contractKind: ContractKind;
  contractEnd?: string | null;
}
export interface OfferItem extends Required<OfferInput> {
  id: string;
  status: OfferStatus;
  askedBy: PersonRef;
  decidedBy: PersonRef | null;
  note: string | null;
  at: string;
}
export interface CandidateDetail extends CandidateItem {
  email: string | null;
  expects: number | null;
  cvName: string | null;
  endNote: string | null;
  opening: { id: string; title: string; status: OpeningStatus };
  /** Their employee file once hired. */
  employeeId: string | null;
  interviews: InterviewItem[];
  offers: OfferItem[];
  notes: Array<{ id: string; text: string; by: PersonRef; at: string }>;
  /** The same phone somewhere else: an earlier application, or an employee's file. */
  before: Array<{ candidateId: string; title: string; stage: CandidateStage; at: string }>;
  file: { id: string; name: string; leftOn: string | null } | null;
}

export interface FriendInput {
  openingId: string;
  name: string;
  phone: string;
  note?: string | null;
}
/** An interview as the interviewer sees it. */
export interface OwnInterview {
  id: string;
  name: string;
  title: string;
  at: string;
  place: string;
  hasCv: boolean;
  verdict: Verdict | null;
  feedback: string | null;
}
/** What everyone sees of hiring: open jobs, the friends they sent, and interviews they hold. */
export interface OwnHiring {
  jobs: Array<{ id: string; title: string; unit: string | null }>;
  friends: Array<{ id: string; name: string; title: string; stage: CandidateStage; at: string }>;
  interviews: OwnInterview[];
}

export const HIRING_ERRORS = ['OPENING_MOVED', 'CANDIDATE_TAKEN', 'CANDIDATE_MOVED', 'CANDIDATE_KNOWN', 'INTERVIEW_AWAY', 'INTERVIEW_BUSY', 'INTERVIEW_MOVED', 'OFFER_WAITING', 'OFFER_MOVED'] as const;
export type HiringError = (typeof HIRING_ERRORS)[number];

/** Two phones are the same when their last ten digits are, however the country code was written. */
export const phoneKey = (phone: string) => phone.replace(/\D/g, '').slice(-10);

import { fmtEgp, type CandidateStage, type OfferStatus, type Opening, type OpeningStatus, type Verdict } from '@nova/shared';
import type { I18n } from './i18n';

const GOOD = 'bg-positive-soft! text-positive!';
const WAITS = 'bg-clock-soft! text-clock-ink!';
const BAD = 'bg-urgent-soft! text-urgent!';

export const openingChip = (s: OpeningStatus) => (s === 'OPEN' ? GOOD : s === 'ASKED' ? WAITS : s === 'REFUSED' ? BAD : '');
export const stageChip = (s: CandidateStage) => (s === 'HIRED' ? GOOD : s === 'OFFER' || s === 'INTERVIEW' ? WAITS : '');
export const verdictChip = (v: Verdict) => (v === 'YES' ? GOOD : v === 'NO' ? BAD : WAITS);
export const offerChip = (s: OfferStatus) => (s === 'APPROVED' || s === 'ACCEPTED' ? GOOD : s === 'PENDING' ? WAITS : s === 'REFUSED' || s === 'DECLINED' ? BAD : '');

export function payRange(i: I18n, o: Pick<Opening, 'salaryFrom' | 'salaryTo'>): string {
  const { salaryFrom: from, salaryTo: to } = o;
  if (from && to) return i.t('hr.hiring.range', { from: fmtEgp(from), to: fmtEgp(to) });
  return from ? i.t('hr.hiring.rangeFrom', { from: fmtEgp(from) }) : to ? i.t('hr.hiring.rangeTo', { to: fmtEgp(to) }) : '';
}
export const running = (o: Opening) => o.stages.NEW + o.stages.INTERVIEW + o.stages.OFFER;

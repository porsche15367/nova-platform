import { fmtDay, normalizePhone, type LeadDetail, type LeadSummary, type MeetingPlace } from '@nova/shared';
import type { I18n } from '@/lib/i18n';

/** "Apartment, 3 rooms, Mountain View": the same wording as the web. */
export function want(i: I18n, l: Pick<LeadSummary, 'propertyType' | 'rooms' | 'project'>) {
  const parts = [l.propertyType ? i.t(`types.${l.propertyType}`) : i.t('common.request')];
  if (l.rooms) parts.push(roomsText(i, l.rooms));
  // Isolated, so a Latin place name inside an Arabic line keeps its own direction and truncates at its end.
  if (l.project) parts.push(isolate(l.project));
  return parts.join(i.sep);
}

/** "3 rooms", and "1 room" rather than "1 rooms". */
export const roomsText = (i: I18n, n: number) =>
  n === 1 ? i.t('mobile.oneRoom') : `${n} ${i.t('intake.rooms').toLowerCase()}`;

/** The same text without direction isolates, for screen-reader labels. */
export const plain = (s: string) => s.replace(/[\u2066-\u2069]/g, '');

/** Wraps text in a first-strong isolate (U+2068 … U+2069): it takes its own direction without reordering the line around it. */
export const isolate = (s: string) => `\u2068${s}\u2069`;

/** "+20 100 000 0004" for an Egyptian mobile, "+<digits>" for anything else. Local numbers (010…) get the country code first. */
export function fmtPhone(phone: string) {
  const d = normalizePhone(phone);
  const m = /^20(1\d)(\d)(\d{3})(\d{4})$/.exec(d);
  return m ? `+20 ${m[1]}${m[2]} ${m[3]} ${m[4]}` : d ? `+${d}` : phone;
}

export function budget(i: I18n, l: Pick<LeadSummary, 'budgetMin' | 'budgetMax'>) {
  if (!l.budgetMin && !l.budgetMax) return null;
  if (l.budgetMin && l.budgetMax) {
    const range = `${i.money(l.budgetMin)} ${i.t('common.to')} ${i.money(l.budgetMax)}`;
    // The Arabic range starts with a Latin "4M", which would lay it out left to right and mix the amounts up.
    return i.rtl ? `\u2067${range}\u2069` : range;
  }
  return i.money(l.budgetMin ?? l.budgetMax);
}

/** The phone number as WhatsApp's link wants it: digits only, with the country code. */
export function waLink(phone: string) {
  return `https://wa.me/${normalizePhone(phone)}`;
}

export function telLink(phone: string) {
  return `tel:+${normalizePhone(phone)}`;
}

/** "26 Dec, 5:00 pm · Our office" */
export const meetingLine = (i: I18n, l: Pick<LeadSummary, 'meetingAt' | 'meetingPlace'>) =>
  [i.dt(l.meetingAt), l.meetingPlace ? i.t(`meetings.places.${l.meetingPlace}`) : null]
    .filter(Boolean)
    .join(' · ');

/** What comes next, or why it stopped: the callback, the meeting, the attempts or the reason. Null when there is none. */
export function nextLine(
  i: I18n,
  l: Pick<
    LeadSummary,
    'status' | 'callbackAt' | 'meetingAt' | 'meetingPlace' | 'notReachableCount' | 'lostReason'
  >,
): string | null {
  if (l.status === 'CALL_BACK' && l.callbackAt) return i.t('leads.callbackAt', { at: i.dt(l.callbackAt) });
  if (l.status === 'MEETING' && l.meetingAt) return i.t('meetings.at', { at: meetingLine(i, l) });
  if (l.status === 'NOT_REACHABLE' && l.notReachableCount > 1)
    return i.t('lost.attempts', { n: l.notReachableCount });
  if (l.status === 'NOT_INTERESTED' && l.lostReason) return i.t(`lost.reasons.${l.lostReason}`);
  return null;
}

/** One line of a lead's history, for managers. */
export function historyLine(i: I18n, e: NonNullable<LeadDetail['history']>[number]) {
  const d = e.data as Record<string, string | number | undefined>;
  // Extending says the new last day, ending says the one that passed.
  const day = e.type.startsWith('RESERVATION_') ? (d.to ?? d.day) : undefined;
  const cleared = e.type === 'REFERRAL_CHANGED' && !d.to;
  const text = i.t(cleared ? 'events.REFERRAL_CLEARED' : `events.${e.type}`, {
    name: String(d.to ?? ''),
    unit: String(d.unit ?? ''),
    day: day ? fmtDay(String(day), i.locale) : '',
    to: String(d.toName ?? ''),
    action: d.action ? i.t(`actions.${d.action}`) : '',
    n: Number(d.minutes ?? 15),
    code: String(d.code ?? ''),
    status: String(d.status ?? ''),
    campaign: String(d.to ?? i.t('campaigns.none')),
  });
  return [
    text,
    e.type === 'REFERRAL_CHANGED' && d.from ? i.t('history.was', { name: String(d.from) }) : null,
    e.type === 'DEAL_CREATED' && d.percent
      ? i.t(Number(d.percent) < 0 ? 'gap.below' : 'gap.above', { n: Math.abs(Number(d.percent)) })
      : null,
    (e.type === 'RESERVATION_EXTENDED' || e.type === 'DEAL_CANCELLED') && d.reason ? String(d.reason) : null,
    d.meetingResult ? i.t(`meetings.result.${d.meetingResult}`) : null,
    e.type === 'ACTION' && d.meetingAt
      ? meetingLine(i, {
          meetingAt: String(d.meetingAt),
          meetingPlace: (d.meetingPlace ?? null) as MeetingPlace | null,
        })
      : null,
    d.lostReason ? i.t(`lost.reasons.${d.lostReason}`) : null,
    d.attempt ? i.t('history.attempt', { n: d.attempt }) : null,
    e.actor?.name,
  ]
    .filter(Boolean)
    .join(' · ');
}

import { normalizePhone, type LeadSummary } from '@nova/shared';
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
  if (l.budgetMin && l.budgetMax)
    return `${i.money(l.budgetMin)} ${i.t('common.to')} ${i.money(l.budgetMax)}`;
  return i.money(l.budgetMin ?? l.budgetMax);
}

/** The phone number as WhatsApp's link wants it: digits only, with the country code. */
export function waLink(phone: string) {
  return `https://wa.me/${normalizePhone(phone)}`;
}

export function telLink(phone: string) {
  return `tel:+${normalizePhone(phone)}`;
}

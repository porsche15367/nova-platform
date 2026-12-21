import type { LeadSummary } from '@nova/shared';
import type { I18n } from '@/lib/i18n';

/** "Apartment, 3 rooms, Mountain View": the same wording as the web. */
export function want(i: I18n, l: Pick<LeadSummary, 'propertyType' | 'rooms' | 'project'>) {
  const parts = [l.propertyType ? i.t(`types.${l.propertyType}`) : i.t('common.request')];
  if (l.rooms) parts.push(`${l.rooms} ${i.t('intake.rooms').toLowerCase()}`);
  if (l.project) parts.push(l.project);
  return parts.join(i.sep);
}

export function budget(i: I18n, l: Pick<LeadSummary, 'budgetMin' | 'budgetMax'>) {
  if (!l.budgetMin && !l.budgetMax) return null;
  if (l.budgetMin && l.budgetMax)
    return `${i.money(l.budgetMin)} ${i.t('common.to')} ${i.money(l.budgetMax)}`;
  return i.money(l.budgetMin ?? l.budgetMax);
}

/** The phone number as WhatsApp's link wants it: digits only, with the country code. */
export function waLink(phone: string) {
  return `https://wa.me/${phone.replace(/\D/g, '')}`;
}

export function telLink(phone: string) {
  return `tel:${phone.startsWith('+') ? phone : '+' + phone.replace(/\D/g, '')}`;
}

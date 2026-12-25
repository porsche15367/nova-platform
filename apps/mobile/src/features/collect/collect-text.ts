import { ApiError } from '@nova/api-client';
import type { CollectionItem } from '@nova/shared';
import { errorText } from '@/lib/api';
import type { I18n } from '@/lib/i18n';
import { isolate } from '@/features/leads/lead-text';

/** "1 day late", or nothing when it isn't. */
export function lateText(i: I18n, daysLate: number): string | null {
  if (!daysLate) return null;
  return daysLate === 1 ? i.t('collect.late.one') : i.t('collect.late.many', { n: daysLate });
}

/** Unit, project and developer on one line, each kept in its own direction. */
export const unitLine = (d: Pick<CollectionItem, 'unit' | 'project' | 'developer'>) =>
  [d.unit, d.project, d.developer]
    .filter((x): x is string => !!x)
    .map(isolate)
    .join(' · ');

/** A refusal in the reader's language when the server gave a code we know. */
export function refusal(i: I18n, e: unknown): string {
  const code = e instanceof ApiError ? (e.body as { code?: string } | null)?.code : undefined;
  return (code && i.raw<string>(`collect.err.${code}`)) || errorText(e, i.t('common.error'));
}

/** This phone's day, as the server wants it ('2027-01-31'). */
export const dayOf = (d: Date) => d.toLocaleDateString('en-CA');

/** The first time offered for a new reminder: tomorrow at 10:00, when the daily ones ring. */
export function tomorrowMorning(now = new Date()): Date {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 10);
}

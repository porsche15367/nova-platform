import type { PlanStatus } from '@nova/shared';
import { errorMessage } from '../core/api';
import { ApiError } from '../core/api';
import type { I18n } from '../core/i18n';

export const PLAN_TONE: Record<PlanStatus, string> = {
  MISSING: 'bg-clock-soft! text-clock-ink!',
  READY: 'bg-action-soft! text-action!',
  CHECKED: 'bg-positive-soft! text-positive!',
  RETURNED: 'bg-urgent-soft! text-urgent!',
};

/** Today in this browser, as a date input wants it. */
export const localDay = () => new Date().toLocaleDateString('en-CA');

/** A refusal in the reader's language when the server gave a code we know. */
export function planError(i: I18n, e: unknown): string {
  const code = e instanceof ApiError ? (e.body as { code?: string } | null)?.code : undefined;
  return (code && i.raw<string>(`plans.err.${code}`)) || errorMessage(e);
}

import { fmtDay, HR_ERRORS, type HrError } from '@nova/shared';
import { ApiError, errorMessage } from './api';
import type { I18n } from './i18n';

/** A refusal by HR in the reader's language; anything else as the server said it. */
export function hrMessage(i: I18n, e: unknown): string {
  const code = e instanceof ApiError ? (e.body as { code?: HrError } | undefined)?.code : undefined;
  return code && HR_ERRORS.includes(code) ? i.t(`hr.err.${code}`) : errorMessage(e);
}

export const dayOf = (i: I18n, day: string) => fmtDay(day, i.locale);

/** Today where the company works, whatever the laptop's clock is set to. */
export function today(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

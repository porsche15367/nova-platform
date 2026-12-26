import { computed, inject, Injectable } from '@angular/core';
import { addMonths, FINANCE_ERRORS, fmtDay, fmtMonth, savedText, type FinanceError } from '@nova/shared';
import { api, ApiError, errorMessage, query } from '../../core/api';
import { I18n } from '../../core/i18n';
import { Session } from '../../core/session';
import type { SelectOption } from '../../ui/select';

/** What every accounting page shares: the books themselves, who may write, and the words for names, dates and refusals. */
@Injectable()
export class Books {
  readonly i = inject(I18n);
  private readonly s = inject(Session);
  readonly q = query(() => ['fin-books'], () => api.finance.books());
  /** Who approves payments, and how many wait. Refreshed with every payment alert. */
  readonly approver = query(() => (this.books() ? ['fin-approver'] : null), () => api.finance.approver(), { refreshMs: 60_000 });
  readonly books = computed(() => this.q.data()?.books ?? null);
  readonly canWrite = computed(() => this.s.has('FINANCE'));

  readonly name = (a: { nameEn: string; nameAr: string }) => (this.i.locale === 'ar' ? a.nameAr : a.nameEn);
  readonly day = (d: string) => fmtDay(d, this.i.locale);
  readonly month = (m: string) => fmtMonth(m, this.i.locale);

  /** A payee or memo as it was typed, or in the reader's language when Nova wrote it. */
  readonly text = (s: string) => savedText(this.i, s);

  /** A refusal by the books in the reader's language; anything else as the server said it. */
  readonly error = (e: unknown): string => {
    const code = e instanceof ApiError ? (e.body as { code?: FinanceError } | undefined)?.code : undefined;
    return code && FINANCE_ERRORS.includes(code) ? this.i.t(`fin.err.${code}`) : errorMessage(e);
  };

  /** The month to look back on: the last one that ended, or the first of the books. */
  readonly lastMonth = computed(() => {
    const last = addMonths(today().slice(0, 7), -1);
    const first = this.books()?.startMonth ?? last;
    return last < first ? first : last;
  });

  /** Months to pick from: the start of the books to now, newest first. */
  readonly months = computed<SelectOption[]>(() => {
    const first = this.books()?.startMonth;
    if (!first) return [];
    const last = today().slice(0, 7);
    const out: SelectOption[] = [];
    for (let m = last > first ? last : first; m >= first; m = addMonths(m, -1)) out.push({ value: m, label: this.month(m) });
    return out;
  });
}

/** Today where the company works, whatever the laptop's clock is set to. */
export function today(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

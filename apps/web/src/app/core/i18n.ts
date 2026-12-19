import { Injectable } from '@angular/core';
import { ar, en, type Dict } from './dict';

export type Locale = 'en' | 'ar';

/** Language is fixed for the page's life: switching sets a cookie and reloads, so the direction is right from the first paint. */
@Injectable({ providedIn: 'root' })
export class I18n {
  readonly locale: Locale = document.documentElement.lang === 'ar' ? 'ar' : 'en';
  readonly dir = this.locale === 'ar' ? 'rtl' : 'ltr';
  private readonly dict: Dict = this.locale === 'ar' ? ar : en;

  readonly t = (path: string, vars?: Record<string, string | number>): string => {
    let s = this.raw<string>(path);
    if (typeof s !== 'string') s = path;
    if (vars) for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, String(v));
    return s;
  };

  readonly dt = (iso: string | null | undefined) => fmtDateTime(iso, this.locale);
  readonly ago = (iso: string | null | undefined) => fmtAgo(iso, this.locale);
  readonly num = fmtNumber;
  readonly money = fmtMoney;

  /** Raw lookup for non-string entries, such as [title, body] pairs. */
  raw<T>(path: string): T | undefined {
    let cur: unknown = this.dict;
    for (const k of path.split('.')) cur = (cur as Record<string, unknown> | undefined)?.[k];
    return cur as T | undefined;
  }
}

/** Western digits in both languages, as agreed. */
export function fmtNumber(n: number) {
  return new Intl.NumberFormat('en-US').format(n);
}

export function fmtMoney(n: number | null | undefined) {
  if (n == null) return '—';
  if (n >= 1_000_000) return `${fmtNumber(Math.round(n / 100_000) / 10)}M`;
  if (n >= 1_000) return `${fmtNumber(Math.round(n / 1000))}K`;
  return fmtNumber(n);
}

export function fmtDateTime(iso: string | null | undefined, locale: Locale) {
  if (!iso) return '—';
  return new Intl.DateTimeFormat(locale === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB', {
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(iso));
}

export function fmtAgo(iso: string | null | undefined, locale: Locale) {
  if (!iso) return '';
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  const rtf = new Intl.RelativeTimeFormat(locale === 'ar' ? 'ar-EG-u-nu-latn' : 'en', { numeric: 'auto' });
  if (Math.abs(mins) < 60) return rtf.format(-mins, 'minute');
  if (Math.abs(mins) < 60 * 24) return rtf.format(-Math.round(mins / 60), 'hour');
  return rtf.format(-Math.round(mins / 1440), 'day');
}

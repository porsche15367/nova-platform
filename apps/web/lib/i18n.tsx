'use client';
import { createContext, useContext, useMemo } from 'react';
import { ar, en, type Dict } from './dict';

export type Locale = 'en' | 'ar';

const Ctx = createContext<{ locale: Locale; dict: Dict }>({ locale: 'en', dict: en });

export function I18nProvider({ locale, children }: { locale: Locale; children: React.ReactNode }) {
  const value = useMemo(() => ({ locale, dict: locale === 'ar' ? ar : en }), [locale]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** t('leads.title') or t('clock.left', { n: 3 }). */
export function useT() {
  const { dict, locale } = useContext(Ctx);
  function t(path: string, vars?: Record<string, string | number>): string {
    let cur: unknown = dict;
    for (const k of path.split('.')) cur = (cur as Record<string, unknown> | undefined)?.[k];
    let s = typeof cur === 'string' ? cur : path;
    if (vars) for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, String(v));
    return s;
  }
  /** Raw lookup for non-string entries, such as [title, body] pairs. */
  function raw<T>(path: string): T | undefined {
    let cur: unknown = dict;
    for (const k of path.split('.')) cur = (cur as Record<string, unknown> | undefined)?.[k];
    return cur as T | undefined;
  }
  return { t, raw, locale, dir: locale === 'ar' ? 'rtl' : 'ltr' } as const;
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

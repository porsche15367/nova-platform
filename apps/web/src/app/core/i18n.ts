import { Injectable } from '@angular/core';
import { ar, en, type Dict } from './dict';
import {
  fmtAgo,
  fmtDateTime,
  fmtDuration,
  fmtMoney,
  fmtNumber,
  type DurWords,
  type Locale,
} from '@nova/shared';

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
  /** "45 min", "10 h 15 m", "2 d 3 h": a span of minutes, short enough for a chip. */
  readonly dur = (minutes: number) => fmtDuration(minutes, this.raw<DurWords>('dur')!);
  readonly num = fmtNumber;
  readonly money = fmtMoney;

  /** Raw lookup for non-string entries, such as [title, body] pairs. */
  raw<T>(path: string): T | undefined {
    let cur: unknown = this.dict;
    for (const k of path.split('.')) cur = (cur as Record<string, unknown> | undefined)?.[k];
    return cur as T | undefined;
  }
}

export {
  fmtNumber,
  fmtMoney,
  fmtDateTime,
  fmtAgo,
  fmtDuration,
  type DurWords,
  type Locale,
} from '@nova/shared';

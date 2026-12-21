/** Formatting shared by the web and mobile apps, so numbers, money and times read the same everywhere. */

export type Locale = 'en' | 'ar';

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

export type DurWords = { lt1: string; m: string; hm: string; h: string; dh: string; d: string };

/**
 * A span of whole minutes, in the two largest units that matter: minutes under an hour,
 * hours and minutes under a day, then days and hours. A zero second unit is left out.
 */
export function fmtDuration(minutes: number, w: DurWords) {
  if (minutes > 0 && minutes < 1) return w.lt1;
  const total = Math.max(0, Math.round(minutes));
  const fill = (tpl: string, v: Record<string, number>) =>
    tpl.replace(/\{(\w)\}/g, (_, k: string) => String(v[k]));
  if (total < 60) return fill(w.m, { m: total });
  if (total < 1440) {
    const h = Math.floor(total / 60),
      m = total % 60;
    return m ? fill(w.hm, { h, m }) : fill(w.h, { h });
  }
  const d = Math.floor(total / 1440),
    h = Math.floor((total % 1440) / 60);
  return h ? fill(w.dh, { d, h }) : fill(w.d, { d });
}

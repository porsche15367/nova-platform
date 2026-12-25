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

/** Arabic-Indic (٠–٩) and Persian (۰–۹) digits to 0–9. */
export function westernDigits(s: string): string {
  return s.replace(/[\u0660-\u0669\u06f0-\u06f9]/g, (d) => String((d.charCodeAt(0) & 0xf) % 10));
}

/** `year` is for records that are kept for good, where "12 Mar" alone is not enough. */
export function fmtDateTime(iso: string | null | undefined, locale: Locale, year = false) {
  if (!iso) return '—';
  // The phones' engine ignores -u-nu-latn, so the digits are converted after formatting too.
  return westernDigits(new Intl.DateTimeFormat(locale === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB', {
    day: 'numeric',
    month: 'short',
    year: year ? 'numeric' : undefined,
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(iso)));
}

type AgoUnit = 'minute' | 'hour' | 'day';

/** Arabic plural forms (CLDR): one, two, few (3–10), many (11–99), other (100, 101, 102…). */
function arForm(n: number): 'one' | 'two' | 'few' | 'many' | 'other' {
  const m = n % 100;
  if (n === 1) return 'one';
  if (n === 2) return 'two';
  if (m >= 3 && m <= 10) return 'few';
  if (m >= 11 && m <= 99) return 'many';
  return 'other';
}

const AR_WORDS: Record<AgoUnit, Record<'one' | 'two' | 'few' | 'many' | 'other', string>> = {
  minute: { one: 'دقيقة واحدة', two: 'دقيقتين', few: 'دقائق', many: 'دقيقة', other: 'دقيقة' },
  hour: { one: 'ساعة واحدة', two: 'ساعتين', few: 'ساعات', many: 'ساعة', other: 'ساعة' },
  day: { one: 'يوم واحد', two: 'يومين', few: 'أيام', many: 'يومًا', other: 'يوم' },
};

/**
 * The same words as Intl.RelativeTimeFormat with numeric 'auto', written out by hand because the phones'
 * JavaScript engine (Hermes) has no Intl.RelativeTimeFormat. A test checks it against Intl.
 */
export function fmtRelative(value: number, unit: AgoUnit, locale: Locale): string {
  const n = Math.abs(value);
  const past = value < 0 || Object.is(value, -0);
  if (locale === 'ar') {
    if (n === 0) return { minute: 'هذه الدقيقة', hour: 'الساعة الحالية', day: 'اليوم' }[unit];
    if (unit === 'day' && n === 1) return past ? 'أمس' : 'غدًا';
    if (unit === 'day' && n === 2) return past ? 'أول أمس' : 'بعد الغد';
    const form = arForm(n);
    const words = form === 'one' || form === 'two' ? AR_WORDS[unit][form] : `${n} ${AR_WORDS[unit][form]}`;
    return `${past ? 'قبل' : 'خلال'} ${words}`;
  }
  if (n === 0) return { minute: 'this minute', hour: 'this hour', day: 'today' }[unit];
  if (unit === 'day' && n === 1) return past ? 'yesterday' : 'tomorrow';
  const words = `${fmtNumber(n)} ${unit}${n === 1 ? '' : 's'}`;
  return past ? `${words} ago` : `in ${words}`;
}

export function fmtAgo(iso: string | null | undefined, locale: Locale) {
  if (!iso) return '';
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (Math.abs(mins) < 60) return fmtRelative(-mins, 'minute', locale);
  if (Math.abs(mins) < 60 * 24) return fmtRelative(-Math.round(mins / 60), 'hour', locale);
  return fmtRelative(-Math.round(mins / 1440), 'day', locale);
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

/** A calendar day ('2027-01-31') as "31 Jan 2027", with no time zone shifting it. */
export function fmtDay(day: string, locale: Locale) {
  return westernDigits(new Intl.DateTimeFormat(locale === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`)));
}

/** Just the time of an instant, beside a day that is already shown. */
export function fmtTime(iso: string | null | undefined, locale: Locale) {
  if (!iso) return '—';
  return westernDigits(new Intl.DateTimeFormat(locale === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB', { hour: 'numeric', minute: '2-digit' }).format(new Date(iso)));
}

/** A calendar day as "Mon 28 Dec", for picking one of the next few. */
export function fmtWeekday(day: string, locale: Locale) {
  return westernDigits(new Intl.DateTimeFormat(locale === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`)));
}

/** A month ('2027-01') as "January 2027". */
export function fmtMonth(month: string, locale: Locale) {
  return westernDigits(new Intl.DateTimeFormat(locale === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${month}-01T00:00:00Z`)));
}

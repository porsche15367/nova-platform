import {
  dictAr,
  dictEn,
  fmtAgo,
  fmtDateTime,
  fmtDuration,
  fmtMoney,
  fmtNumber,
  type Dict,
  type DurWords,
} from '@nova/shared';
import * as Updates from 'expo-updates';
import { useMemo } from 'react';
import { DevSettings, I18nManager, Platform } from 'react-native';
import { usePrefs, type Locale } from './prefs';

export type Vars = Record<string, string | number>;

function lookup(dict: Dict, path: string): unknown {
  let cur: unknown = dict;
  for (const k of path.split('.')) cur = (cur as Record<string, unknown> | undefined)?.[k];
  return cur;
}

export function translator(locale: Locale) {
  const dict = locale === 'ar' ? dictAr : dictEn;
  const t = (path: string, vars?: Vars): string => {
    let s = lookup(dict, path);
    if (typeof s !== 'string') s = path;
    let out = s as string;
    if (vars) for (const [k, v] of Object.entries(vars)) out = out.replaceAll(`{${k}}`, String(v));
    return out;
  };
  return {
    locale,
    rtl: locale === 'ar',
    t,
    raw: <T>(path: string) => lookup(dict, path) as T | undefined,
    dt: (iso: string | null | undefined) => fmtDateTime(iso, locale),
    ago: (iso: string | null | undefined) => fmtAgo(iso, locale),
    dur: (minutes: number) => fmtDuration(minutes, lookup(dict, 'dur') as DurWords),
    num: fmtNumber,
    money: fmtMoney,
    /** The list comma in the reader's language. */
    sep: locale === 'ar' ? '، ' : ', ',
  };
}

export type I18n = ReturnType<typeof translator>;

/** Words, dates and numbers in the user's language. Digits stay 0-9 in both, as on the web. */
export function useI18n(): I18n {
  const locale = usePrefs((s) => s.locale);
  return useMemo(() => translator(locale), [locale]);
}

/**
 * Right to left is a native layout setting, so it applies from the next launch. When the language changes
 * we set it and restart the JavaScript at once, so every native screen (headers, tabs, sheets) flips too.
 */
export async function applyDirection(locale: Locale): Promise<void> {
  const rtl = locale === 'ar';
  if (Platform.OS === 'web') {
    document.documentElement.dir = rtl ? 'rtl' : 'ltr';
    document.documentElement.lang = locale;
    return;
  }
  I18nManager.allowRTL(true);
  if (I18nManager.isRTL === rtl) return;
  I18nManager.forceRTL(rtl);
  if (__DEV__) DevSettings.reload();
  else await Updates.reloadAsync();
}

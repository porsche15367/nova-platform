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
import { savePrefsNow, usePrefs, type Locale } from './prefs';
import { storage } from './storage';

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
 * Whether the screen is laid out right to left now, for mirroring arrows. Phones report it themselves; the
 * web preview has no such setting, so there it follows the language.
 */
export function useRtl(): boolean {
  const locale = usePrefs((s) => s.locale);
  return Platform.OS === 'web' ? locale === 'ar' : I18nManager.isRTL;
}

/**
 * Right to left is a native layout setting, so it applies from the next launch. When the language changes
 * we set it and restart the JavaScript at once, so every native screen (headers, tabs, sheets) flips too.
 */
const RELOAD_KEY = 'nova.dirReloadAt';

/**
 * Turning right-to-left on or off needs a restart of the JS app. Two guards keep that from looping:
 * the chosen language is saved before the restart (so the next launch doesn't flip it back), and a
 * restart to the same direction is never repeated within 30 seconds (if it didn't take, the direction
 * shows on the next launch instead). Switching back the other way restarts at once.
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
  try {
    const target = rtl ? 'rtl' : 'ltr';
    const [lastTarget, lastAt] = ((await storage.get(RELOAD_KEY)) ?? '').split(':');
    if (lastTarget === target && Date.now() - Number(lastAt) < 30_000) return;
    await storage.set(RELOAD_KEY, `${target}:${Date.now()}`);
    await savePrefsNow();
  } catch {
    return; // Without the guard a restart could loop, so don't restart.
  }
  if (__DEV__) DevSettings.reload();
  else await Updates.reloadAsync().catch(() => undefined);
}

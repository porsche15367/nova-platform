import { useEffect } from 'react';
import { Appearance, Platform, useColorScheme } from 'react-native';
import { usePrefs } from './prefs';
import { palette, type Colors, type Scheme } from './theme';

/** The colour set for the user's choice: light, dark, or the phone's setting. */
export function useScheme(): Scheme {
  const pref = usePrefs((s) => s.theme);
  const system = useColorScheme();
  if (pref === 'system') return system === 'dark' ? 'dark' : 'light';
  return pref;
}

export function useColors(): Colors {
  return palette[useScheme()];
}

/** Tells the native side (headers, tab bar, pickers, keyboard) about the user's choice, so they match. */
export function useNativeAppearance() {
  const pref = usePrefs((s) => s.theme);
  useEffect(() => {
    if (Platform.OS === 'web') return;
    Appearance.setColorScheme(pref === 'system' ? 'unspecified' : pref);
  }, [pref]);
}

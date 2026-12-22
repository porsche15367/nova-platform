import type { AssignedWindow, LeadSource, LeadStatus, PropertyType } from '@nova/shared';
import { getLocales } from 'expo-localization';
import { useSyncExternalStore } from 'react';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { zustandStorage } from './storage';

export type Locale = 'en' | 'ar';
export type ThemePref = 'light' | 'dark' | 'system';

export type LeadType = 'ALL' | 'FRESH' | 'COLD';
/** The status chips on My leads: the special ones plus the open outcomes. */
export type StatusKey = 'needs' | 'open' | 'closed' | Exclude<LeadStatus, 'NOT_INTERESTED' | 'DONE_DEAL'>;

export interface LeadView {
  type: LeadType;
  status: StatusKey;
  propertyType?: PropertyType;
  source?: LeadSource;
  assigned?: AssignedWindow;
}

export const DEFAULT_VIEW: LeadView = { type: 'ALL', status: 'open' };

interface Prefs {
  locale: Locale;
  theme: ThemePref;
  /** The salesman's My leads view, kept so coming back to the app opens the same list. */
  leadView: LeadView;
  setLocale: (l: Locale) => void;
  setTheme: (t: ThemePref) => void;
  setLeadView: (v: Partial<LeadView>) => void;
  resetLeadFilters: () => void;
}

const deviceLocale = (): Locale => (getLocales()[0]?.languageCode === 'ar' ? 'ar' : 'en');

/** App-only state (no server data: that lives in TanStack Query). Saved on the device. */
export const usePrefs = create<Prefs>()(
  persist(
    (set) => ({
      locale: deviceLocale(),
      theme: 'system',
      leadView: DEFAULT_VIEW,
      setLocale: (locale) => set({ locale }),
      setTheme: (theme) => set({ theme }),
      setLeadView: (v) => set((s) => ({ leadView: { ...s.leadView, ...v } })),
      resetLeadFilters: () =>
        set((s) => ({
          leadView: { ...s.leadView, propertyType: undefined, source: undefined, assigned: undefined },
        })),
    }),
    {
      name: 'nova.prefs',
      storage: createJSONStorage(() => zustandStorage),
      partialize: (s) => ({ locale: s.locale, theme: s.theme, leadView: s.leadView }),
    },
  ),
);

/** True once the saved preferences are read from the device, so the first screen has the right language and theme. */
export function usePrefsHydrated(): boolean {
  return useSyncExternalStore(
    (cb) => usePrefs.persist.onFinishHydration(cb),
    () => usePrefs.persist.hasHydrated(),
  );
}

/** Writes the preferences to the device now and waits for it, for just before the app restarts itself. */
export async function savePrefsNow(): Promise<void> {
  const s = usePrefs.getState();
  await zustandStorage.setItem(
    'nova.prefs',
    JSON.stringify({ state: { locale: s.locale, theme: s.theme, leadView: s.leadView }, version: 0 }),
  );
}

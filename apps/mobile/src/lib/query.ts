import { onlineManager, focusManager, QueryClient } from '@tanstack/react-query';
import * as Network from 'expo-network';
import { AppState, Platform } from 'react-native';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 15_000, retry: 1, refetchOnReconnect: true },
    mutations: { retry: 0 },
  },
});

/** Refetch when the app comes back to the foreground, and pause while the phone has no connection. */
export function wireQueryToApp() {
  const sub = AppState.addEventListener('change', (s) => {
    if (Platform.OS !== 'web') focusManager.setFocused(s === 'active');
  });
  onlineManager.setEventListener((setOnline) => {
    const net = Network.addNetworkStateListener((st) => setOnline(st.isConnected !== false));
    return () => net.remove();
  });
  return () => sub.remove();
}

/** Every key that changes when a lead changes, refreshed together after an action or a live alert. */
export const LEAD_KEYS = [
  ['leads'],
  ['counts'],
  ['lead'],
  ['perf'],
  ['deals'],
  ['matches'],
  ['notifications'],
] as const;
export function refreshLeads() {
  for (const k of LEAD_KEYS) void queryClient.invalidateQueries({ queryKey: [...k] });
}

/** What the accountant follows: the lists, their counts and the open deal. */
export function refreshCollections() {
  void queryClient.invalidateQueries({ queryKey: ['collect'] });
}

/** Everything under My work, and the requests a manager answers. */
export function refreshHr() {
  void queryClient.invalidateQueries({ queryKey: ['hr'] });
}

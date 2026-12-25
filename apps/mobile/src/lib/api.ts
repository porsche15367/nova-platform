import { ApiError, createApiClient } from '@nova/api-client';
import { create } from 'zustand';
import { storage } from './storage';

/**
 * Set per build profile in eas.json. A release build without it stops at launch rather than quietly talking to
 * staging. Only a development run (expo start) falls back to staging.
 */
const STAGING = 'https://web-staging-8edbb3b3.up.railway.app/api';
const configured = process.env.EXPO_PUBLIC_API_URL;
if (!configured && !__DEV__) throw new Error('EXPO_PUBLIC_API_URL is not set for this build.');
export const API_URL = configured ?? STAGING;
const TOKEN_KEY = 'nova.token';

type Status = 'loading' | 'signedOut' | 'signedIn';

interface Auth {
  status: Status;
  token: string | null;
  restore: () => Promise<void>;
  signIn: (email: string, password: string) => Promise<void>;
  /** Drops the token here; the server session is ended too unless it was already dead. */
  signOut: (opts?: { serverToo?: boolean }) => Promise<void>;
}

/** This phone's Expo push token, as last sent to the server. */
export const PUSH_KEY = 'nova.pushToken';

export const useAuth = create<Auth>()((set, get) => ({
  status: 'loading',
  token: null,
  async restore() {
    const token = await storage.get(TOKEN_KEY).catch(() => null);
    set({ token, status: token ? 'signedIn' : 'signedOut' });
  },
  async signIn(email, password) {
    const r = await api.auth.login(email.trim(), password);
    if (!r.token) throw new ApiError(500, 'The server did not return a sign-in token', r);
    await storage.set(TOKEN_KEY, r.token);
    set({ token: r.token, status: 'signedIn' });
  },
  async signOut({ serverToo = true } = {}) {
    if (serverToo && get().token) {
      // This phone stops getting the person's alerts first, while the session still works.
      const push = await storage.get(PUSH_KEY).catch(() => null);
      if (push) await api.notifications.removeDevice(push).catch(() => undefined);
      await api.auth.logout().catch(() => undefined);
    }
    await storage.remove(PUSH_KEY).catch(() => undefined);
    await storage.remove(TOKEN_KEY).catch(() => undefined);
    set({ token: null, status: 'signedOut' });
  },
}));

/** The one API client, shared with the web app's types. Any 401 means the session is gone: back to sign in. */
export const api = createApiClient({
  baseUrl: API_URL,
  client: 'mobile',
  getToken: () => useAuth.getState().token,
  onUnauthorized: () => {
    if (useAuth.getState().status === 'signedIn') void useAuth.getState().signOut({ serverToo: false });
  },
});

/** The server's message when there is one, else a plain fallback. */
export function errorText(e: unknown, fallback: string): string {
  if (e instanceof ApiError && e.status !== 0 && e.message) return e.message;
  return fallback;
}

/** The code the server refused with, when it gave one, for words in the reader's language. */
export const refusal = (e: unknown): string | undefined =>
  e instanceof ApiError ? (e.body as { code?: string } | null)?.code : undefined;

export function isOffline(e: unknown): boolean {
  return e instanceof TypeError && /network/i.test(e.message);
}

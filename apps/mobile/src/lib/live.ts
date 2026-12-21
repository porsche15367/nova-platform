import type { NotificationItem, NotificationState } from '@nova/shared';
import * as Haptics from 'expo-haptics';
import { useEffect } from 'react';
import { AppState } from 'react-native';
import { io, type Socket } from 'socket.io-client';
import { create } from 'zustand';
import { API_URL, useAuth } from './api';
import { queryClient, refreshLeads } from './query';

/** The alert that needs action now, shown over the app until it's opened or put off. */
interface UrgentState {
  current: NotificationItem | null;
  set: (n: NotificationItem | null) => void;
}
export const useUrgent = create<UrgentState>()((set) => ({
  current: null,
  set: (current) => set({ current }),
}));

/** The bell's counts, kept current by the socket. */
export const NOTIF_STATE_KEY = ['notifications', 'state'] as const;

/**
 * Live alerts over Socket.IO, the same endpoint the web uses, with the token in the handshake.
 * Each alert refreshes the lead lists and counts. Urgent ones (a lead that needs action) buzz and pop up.
 */
export function useLive(signedIn: boolean) {
  useEffect(() => {
    if (!signedIn) return;
    const token = useAuth.getState().token;
    if (!token) return;
    const origin = API_URL.replace(/\/api\/?$/, '');
    const sock: Socket = io(origin, {
      path: '/api/socket.io',
      addTrailingSlash: false,
      transports: ['websocket'],
      auth: { token },
    });
    sock.on('notifications:state', (st: NotificationState) =>
      queryClient.setQueryData(NOTIF_STATE_KEY, { unread: st.unread, unseen: st.unseen }),
    );
    sock.on('notification', (n: NotificationItem) => {
      refreshLeads();
      if (n.urgent) {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
        useUrgent.getState().set(n);
      }
    });
    sock.io.on('reconnect', () => refreshLeads());
    // Sockets sleep in the background; reconnect and catch up when the app is opened again.
    const app = AppState.addEventListener('change', (s) => {
      if (s === 'active' && !sock.connected) sock.connect();
    });
    return () => {
      app.remove();
      sock.removeAllListeners();
      sock.disconnect();
    };
  }, [signedIn]);
}

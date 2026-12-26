import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import type { NotificationItem } from '@nova/shared';
import { router } from 'expo-router';
import { useEffect } from 'react';
import { Platform } from 'react-native';
import { alertHref } from '@/features/alerts/link';
import { api, PUSH_KEY } from './api';
import { storage } from './storage';
import { queryClient } from './query';

/**
 * While the app is open, alerts already arrive live (the list, the badge and the urgent banner), so the system
 * banner stays quiet then and the alert only goes to the notification list.
 */
if (Platform.OS !== 'web') {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: false,
      shouldShowList: true,
      shouldPlaySound: false,
      shouldSetBadge: true,
    }),
  });
}

/** Android groups alerts by channel: urgent ones ring and pop up, the rest arrive quietly. */
async function ensureChannels(t: (k: string) => string) {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync('urgent', {
    name: t('mobile.pushUrgent'),
    importance: Notifications.AndroidImportance.MAX,
    sound: 'default',
    vibrationPattern: [0, 250, 250, 250],
    lightColor: '#0b5d5e',
  });
  await Notifications.setNotificationChannelAsync('default', {
    name: t('mobile.pushOther'),
    importance: Notifications.AndroidImportance.DEFAULT,
  });
}

/** Asks once after sign-in, then sends this phone's push token to the server. Quietly does nothing on failure. */
export function usePushRegistration(signedIn: boolean, t: (k: string) => string) {
  useEffect(() => {
    // Signed out: no count on the app icon.
    if (!signedIn) void Notifications.setBadgeCountAsync(0).catch(() => undefined);
    if (!signedIn || Platform.OS === 'web' || !Device.isDevice) return;
    let cancelled = false;
    void (async () => {
      try {
        await ensureChannels(t);
        let { status } = await Notifications.getPermissionsAsync();
        if (status !== 'granted') status = (await Notifications.requestPermissionsAsync()).status;
        if (status !== 'granted' || cancelled) return;
        const projectId = Constants.expoConfig?.extra?.eas?.projectId as string | undefined;
        const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId });
        if (cancelled) return;
        await api.notifications.addDevice(token, Platform.OS === 'ios' ? 'ios' : 'android');
        await storage.set(PUSH_KEY, token);
      } catch {
        // No push for now (no network, or Android without Firebase set up); the app still works without it.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [signedIn, t]);
}

/** Tapping an alert opens its lead or deal (or the alerts list) and marks it read, also when it started the app. */
export function usePushTaps(signedIn: boolean) {
  const response = Notifications.useLastNotificationResponse();
  useEffect(() => {
    if (!signedIn || !response || Platform.OS === 'web') return;
    if (response.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) return;
    const d = response.notification.request.content.data as {
      notificationId?: string;
      leadId?: string | null;
      dealId?: string | null;
      type?: NotificationItem['type'];
      myWork?: boolean | null;
      leave?: boolean | null;
    };
    if (d.notificationId)
      void api.notifications
        .read([d.notificationId])
        .then(() => queryClient.invalidateQueries({ queryKey: ['notifications'] }))
        .catch(() => undefined);
    const href = alertHref(d);
    if (href) router.push(href);
    else router.navigate('/alerts');
    void Notifications.clearLastNotificationResponseAsync?.();
  }, [response, signedIn]);
}

/** The app icon's count follows the unread alerts as they're read, not only when a push arrives. */
export function useIconBadge(unread: number) {
  useEffect(() => {
    void Notifications.setBadgeCountAsync(unread).catch(() => undefined);
  }, [unread]);
}

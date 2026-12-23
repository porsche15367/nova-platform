import { useQuery } from '@tanstack/react-query';
import { Tabs } from 'expo-router';
import { api } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { useNotifState } from '@/lib/live';
import { isSalesman, rolesOf, seesInsights, useMe, useServerPrefs } from '@/lib/me';
import { headerFont } from '@/lib/theme';
import { useColors } from '@/lib/use-theme';
import { Icon, type IconName } from '@/ui/icon';

/** Signing in, a cold start and a reload all open on My leads. */
export const unstable_settings = { initialRouteName: '(leads)' };
/**
 * The web preview only (used for screenshots and reviews): a bottom tab bar drawn in JS, laid out like the
 * native one the phones get from _layout.tsx.
 */
export default function TabsLayout() {
  useServerPrefs();
  const c = useColors();
  const { t } = useI18n();
  const roles = rolesOf(useMe().data);
  const salesman = isSalesman(roles);
  const counts = useQuery({
    queryKey: ['counts', 'badges'],
    queryFn: () => api.leads.counts(),
    enabled: salesman,
  });
  const notif = useNotifState();
  const icon =
    (name: IconName) =>
    ({ color }: { color: unknown }) => <Icon name={name} size={24} color={String(color)} />;
  const needs = counts.data?.needsAction ?? 0;
  const unread = notif.data?.unread ?? 0;
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: c.action,
        tabBarInactiveTintColor: c.inkMuted,
        tabBarStyle: { backgroundColor: c.surface, borderTopColor: c.line, height: 64, paddingTop: 6 },
        tabBarLabelStyle: { ...headerFont(500), fontSize: 11 },
        tabBarBadgeStyle: { backgroundColor: c.urgent, color: c.urgentInk },
      }}
    >
      <Tabs.Screen
        name="(leads)"
        options={{
          title: salesman ? t('nav.myLeads') : t('nav.allLeads'),
          tabBarIcon: icon(salesman ? 'users' : 'list'),
          tabBarBadge: needs || undefined,
        }}
      />
      <Tabs.Screen
        name="insights"
        options={{
          title: t('mobile.insights'),
          tabBarIcon: icon('chart'),
          href: seesInsights(roles) ? undefined : null,
        }}
      />
      <Tabs.Screen name="inventory" options={{ title: t('nav.inventory'), tabBarIcon: icon('home') }} />
      <Tabs.Screen
        name="alerts"
        options={{ title: t('nav.alerts'), tabBarIcon: icon('bell'), tabBarBadge: unread || undefined }}
      />
      <Tabs.Screen name="more" options={{ title: t('mobile.more'), tabBarIcon: icon('menu') }} />
    </Tabs>
  );
}

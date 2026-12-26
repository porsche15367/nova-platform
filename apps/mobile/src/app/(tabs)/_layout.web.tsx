import { useQuery } from '@tanstack/react-query';
import { Tabs } from 'expo-router';
import { api } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { UrgentBanner } from '@/features/alerts/urgent-banner';
import { useCollectSummary } from '@/features/collect/use-collect';
import { useNotifState } from '@/lib/live';
import { collectsFirst, isSalesman, rolesOf, seesInsights, useMe, useServerPrefs } from '@/lib/me';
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
  const me = useMe().data;
  const roles = rolesOf(me);
  const collects = collectsFirst(me);
  const toCollect = useCollectSummary(collects);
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
  const needs = (collects ? toCollect.data?.now : counts.data?.needsAction) ?? 0;
  const unread = notif.data?.unread ?? 0;
  return (
    <>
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
            title: collects ? t('nav.collect') : salesman ? t('nav.myLeads') : t('nav.allLeads'),
            tabBarIcon: icon(collects ? 'calendar' : 'contact-card'),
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
        <Tabs.Screen
          name="inventory"
          options={{ title: t('nav.inventory'), tabBarIcon: icon('building-search') }}
        />
        <Tabs.Screen
          name="alerts"
          options={{ title: t('nav.alerts'), tabBarIcon: icon('bell'), tabBarBadge: unread || undefined }}
        />
        <Tabs.Screen name="more" options={{ title: t('mobile.more'), tabBarIcon: icon('menu') }} />
      </Tabs>
      <UrgentBanner />
    </>
  );
}

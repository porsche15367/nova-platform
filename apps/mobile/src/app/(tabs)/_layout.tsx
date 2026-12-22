import { useQuery } from '@tanstack/react-query';
import { NativeTabs } from 'expo-router/native-tabs';
import { I18nManager } from 'react-native';
import { api } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { useNotifState } from '@/lib/live';
import { isSalesman, rolesOf, useMe, useServerPrefs } from '@/lib/me';
import { headerFont } from '@/lib/theme';
import { useColors } from '@/lib/use-theme';
import { UrgentBanner } from '@/features/alerts/urgent-banner';

/** Signing in, a cold start and a reload all open on My leads. */
export const unstable_settings = { initialRouteName: 'leads' };
/** The native tab bar (UITabBar on iOS, Material bottom navigation on Android), with the app's own icons. */
/** A screen that throws shows its error instead of a blank screen. */
export { ErrorScreen as ErrorBoundary } from '@/ui/error-screen';

export default function TabsLayout() {
  useServerPrefs();
  const c = useColors();
  const { t } = useI18n();
  const me = useMe();
  const salesman = isSalesman(rolesOf(me.data));
  const counts = useQuery({
    queryKey: ['counts', 'badges'],
    queryFn: () => api.leads.counts(),
    enabled: salesman,
    refetchInterval: 60_000,
  });
  const notif = useNotifState();
  const needs = counts.data?.needsAction ?? 0;
  const unread = notif.data?.unread ?? 0;
  return (
    <>
      <NativeTabs
        tintColor={c.action}
        iconColor={{ default: c.inkMuted, selected: c.action }}
        labelStyle={{
          default: { ...headerFont(500), color: c.inkMuted, fontSize: 11 },
          selected: { ...headerFont(600), color: c.action, fontSize: 11 },
        }}
        backgroundColor={c.surface}
        indicatorColor={c.actionSoft}
        badgeBackgroundColor={c.urgent}
        badgeTextColor={c.urgentInk}
        rippleColor={c.actionSoft}
        labelVisibilityMode="labeled"
        minimizeBehavior="never"
        // iOS takes the tab bar's direction from the phone's own language, not from forceRTL, so it's set here.
        unstable_nativeProps={{ direction: I18nManager.isRTL ? 'rtl' : 'ltr' }}
      >
        <NativeTabs.Trigger name="leads">
          <NativeTabs.Trigger.Label>
            {salesman ? t('nav.myLeads') : t('nav.allLeads')}
          </NativeTabs.Trigger.Label>
          <NativeTabs.Trigger.Icon
            src={
              salesman ? require('../../../assets/tabs/users.png') : require('../../../assets/tabs/list.png')
            }
            renderingMode="template"
          />
          {/* Rendered only above 0: expo-router ignores `hidden` on a badge that has text. */}
          {needs > 0 ? <NativeTabs.Trigger.Badge>{String(needs)}</NativeTabs.Trigger.Badge> : null}
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="inventory">
          <NativeTabs.Trigger.Label>{t('nav.inventory')}</NativeTabs.Trigger.Label>
          <NativeTabs.Trigger.Icon src={require('../../../assets/tabs/home.png')} renderingMode="template" />
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="alerts">
          <NativeTabs.Trigger.Label>{t('nav.alerts')}</NativeTabs.Trigger.Label>
          <NativeTabs.Trigger.Icon src={require('../../../assets/tabs/bell.png')} renderingMode="template" />
          {unread > 0 ? (
            <NativeTabs.Trigger.Badge>{unread > 99 ? '99+' : String(unread)}</NativeTabs.Trigger.Badge>
          ) : null}
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="more">
          <NativeTabs.Trigger.Label>{t('mobile.more')}</NativeTabs.Trigger.Label>
          <NativeTabs.Trigger.Icon src={require('../../../assets/tabs/menu.png')} renderingMode="template" />
        </NativeTabs.Trigger>
      </NativeTabs>
      <UrgentBanner />
    </>
  );
}

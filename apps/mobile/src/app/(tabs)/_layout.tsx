import { useQuery } from '@tanstack/react-query';
import { NativeTabs } from 'expo-router/native-tabs';
import { I18nManager, Platform } from 'react-native';
import { api } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { useCollectSummary } from '@/features/collect/use-collect';
import { useNotifState } from '@/lib/live';
import { collectsFirst, isSalesman, rolesOf, seesInsights, useMe, useServerPrefs } from '@/lib/me';
import { useColors } from '@/lib/use-theme';
import { UrgentBanner } from '@/features/alerts/urgent-banner';
import { useIconBadge } from '@/lib/push';

/** Signing in, a cold start and a reload all open on My leads. */
export const unstable_settings = { initialRouteName: '(leads)' };
/** The native tab bar (UITabBar on iOS, Material bottom navigation on Android), with the app's own icons. */
/** A screen that throws shows its error instead of a blank screen. */
export { ErrorScreen as ErrorBoundary } from '@/ui/error-screen';

/**
 * UIKit lays the iOS tab bar out in the phone's own language, not by forceRTL, so in Arabic on iOS the tabs are
 * listed in reverse to start from the right. (react-native-screens' `direction` prop does this natively, but it
 * overrides the layout direction of every view inside, which broke the search bar and is the likely cause of a
 * blank screen after sign-in in testing.) Android follows forceRTL itself.
 */
const IOS_RTL = Platform.OS === 'ios' && I18nManager.isRTL;

export default function TabsLayout() {
  useServerPrefs();
  const c = useColors();
  const { t } = useI18n();
  const me = useMe();
  const roles = rolesOf(me.data);
  const salesman = isSalesman(roles);
  const insights = seesInsights(roles);
  const collects = collectsFirst(me.data);
  const toCollect = useCollectSummary(collects);
  const counts = useQuery({
    queryKey: ['counts', 'badges'],
    queryFn: () => api.leads.counts(),
    enabled: salesman,
    refetchInterval: 60_000,
  });
  const notif = useNotifState();
  const needs = (collects ? toCollect.data?.now : counts.data?.needsAction) ?? 0;
  const unread = notif.data?.unread ?? 0;
  useIconBadge(unread);
  const triggers = [
    <NativeTabs.Trigger key="leads" name="(leads)">
      <NativeTabs.Trigger.Label>
        {collects ? t('nav.collect') : salesman ? t('nav.myLeads') : t('mobile.tabLeads')}
      </NativeTabs.Trigger.Label>
      <NativeTabs.Trigger.Icon
        src={
          collects
            ? require('../../../assets/tabs/calendar.png')
            : salesman
              ? require('../../../assets/tabs/users.png')
              : require('../../../assets/tabs/list.png')
        }
        renderingMode="template"
      />
      {/* Rendered only above 0: expo-router ignores `hidden` on a badge that has text. */}
      {needs > 0 ? <NativeTabs.Trigger.Badge>{String(needs)}</NativeTabs.Trigger.Badge> : null}
    </NativeTabs.Trigger>,
    <NativeTabs.Trigger key="insights" name="insights" hidden={!insights}>
      <NativeTabs.Trigger.Label>{t('mobile.insights')}</NativeTabs.Trigger.Label>
      <NativeTabs.Trigger.Icon src={require('../../../assets/tabs/chart.png')} renderingMode="template" />
    </NativeTabs.Trigger>,
    <NativeTabs.Trigger key="inventory" name="inventory">
      <NativeTabs.Trigger.Label>{t('nav.inventory')}</NativeTabs.Trigger.Label>
      <NativeTabs.Trigger.Icon src={require('../../../assets/tabs/buildings.png')} renderingMode="template" />
    </NativeTabs.Trigger>,
    <NativeTabs.Trigger key="alerts" name="alerts">
      <NativeTabs.Trigger.Label>{t('mobile.tabAlerts')}</NativeTabs.Trigger.Label>
      <NativeTabs.Trigger.Icon src={require('../../../assets/tabs/bell.png')} renderingMode="template" />
      {unread > 0 ? (
        <NativeTabs.Trigger.Badge>{unread > 99 ? '99+' : String(unread)}</NativeTabs.Trigger.Badge>
      ) : null}
    </NativeTabs.Trigger>,
    <NativeTabs.Trigger key="more" name="more">
      <NativeTabs.Trigger.Label>{t('mobile.more')}</NativeTabs.Trigger.Label>
      <NativeTabs.Trigger.Icon src={require('../../../assets/tabs/menu.png')} renderingMode="template" />
    </NativeTabs.Trigger>,
  ];
  return (
    <>
      <NativeTabs
        tintColor={c.action}
        iconColor={{ default: c.inkMuted, selected: c.action }}
        // The system font and size, as in Apple's and Google's own apps: the app font at a fixed size was
        // cut off ("All l…") when five tabs share the bar.
        labelStyle={{ default: { color: c.inkMuted }, selected: { color: c.action } }}
        backgroundColor={c.surface}
        indicatorColor={c.actionSoft}
        badgeBackgroundColor={c.urgent}
        badgeTextColor={c.urgentInk}
        rippleColor={c.actionSoft}
        labelVisibilityMode="labeled"
        minimizeBehavior="never"
      >
        {IOS_RTL ? [...triggers].reverse() : triggers}
      </NativeTabs>
      <UrgentBanner />
    </>
  );
}

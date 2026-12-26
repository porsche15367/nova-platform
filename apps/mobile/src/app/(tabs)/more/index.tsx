import type { Me } from '@nova/shared';
import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useLeaveWaiting } from '@/features/hr/use-requests';
import { api, useAuth } from '@/lib/api';
import { confirm } from '@/lib/confirm';
import { useI18n } from '@/lib/i18n';
import {
  answersLeave,
  collectsFirst,
  isSalesman,
  isStaff,
  rolesOf,
  seesCampaigns,
  seesCollections,
  seesMeetings,
  useMe,
} from '@/lib/me';
import { usePrefs, type Locale, type ThemePref } from '@/lib/prefs';
import { queryClient } from '@/lib/query';
import { space } from '@/lib/theme';
import { useColors } from '@/lib/use-theme';
import { SectionTitle } from '@/ui/bits';
import { Segmented } from '@/ui/choice';
import { Logo } from '@/ui/icon';
import { ListGroup, ListRow } from '@/ui/list-row';
import { Text } from '@/ui/text';

/** Language and theme are saved on the server too, so the web app opens the same way. */
function savePref(p: { locale?: Locale; theme?: ThemePref }) {
  void api.auth.preferences(p).catch(() => undefined);
  queryClient.setQueryData<Me>(['me'], (m) => (m ? { ...m, ...p } : m));
}

export default function More() {
  const c = useColors();
  const i = useI18n();
  const me = useMe().data;
  const roles = rolesOf(me);
  const salesman = isSalesman(roles);
  // An accountant with no sales role has no leads, so nothing to plan.
  const agenda = !collectsFirst(me);
  // The accountant has it as the first tab already.
  const collect = seesCollections(me) && agenda;
  const meetings = seesMeetings(roles);
  const campaigns = seesCampaigns(roles);
  const waiting = useQuery({
    queryKey: ['leads', 'meeting-counts'],
    queryFn: () => api.leads.meetingCounts(),
    enabled: meetings,
  }).data;
  const staff = isStaff(me);
  const answers = answersLeave(me);
  const requests = useLeaveWaiting().data;
  const theme = usePrefs((s) => s.theme);
  const company = me?.activeCompany?.name;
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={{ paddingBottom: space.xl }}
    >
      <View style={[s.me, { borderColor: c.line, backgroundColor: c.surface }]}>
        <View style={[s.avatar, { backgroundColor: c.actionSoft }]}>
          <Text variant="heading" tone="action">
            {initials(me?.name)}
          </Text>
        </View>
        <View style={{ flex: 1 }}>
          <Text variant="heading">{me?.name ?? ''}</Text>
          <Text variant="small" tone="muted">
            {[roles.map((r) => i.t(`roles.${r}`)).join(i.sep), company].filter(Boolean).join(' · ')}
          </Text>
        </View>
      </View>

      {staff || answers ? (
        <View style={{ marginTop: space.lg }}>
          <ListGroup>
            {staff ? (
              <ListRow first icon="user" label={i.t('hr.mine.title')} onPress={() => router.push('/work')} />
            ) : null}
            {answers ? (
              <ListRow
                first={!staff}
                icon="calendar"
                label={i.t('mobile.requests')}
                value={requests?.length ? String(requests.length) : undefined}
                onPress={() => router.push('/work/requests')}
              />
            ) : null}
          </ListGroup>
        </View>
      ) : null}

      <SectionTitle>{i.t('mobile.work')}</SectionTitle>
      <ListGroup>
        {agenda ? (
          <ListRow first icon="calendar" label={i.t('nav.agenda')} onPress={() => router.push('/agenda')} />
        ) : null}
        {salesman ? (
          <ListRow icon="building" label={i.t('nav.myDeals')} onPress={() => router.push('/deals')} />
        ) : null}
        {salesman ? (
          <ListRow
            icon="chart"
            label={i.t('nav.myPerformance')}
            onPress={() => router.push('/performance')}
          />
        ) : null}
        {meetings ? (
          <ListRow
            icon="handshake"
            label={i.t('nav.meetings')}
            value={waiting?.LATE ? `${i.t('meetings.when.LATE')}: ${waiting.LATE}` : undefined}
            onPress={() => router.push('/meetings')}
          />
        ) : null}
        {campaigns ? (
          <ListRow
            icon="megaphone"
            label={i.t('campaigns.insights.title')}
            onPress={() => router.push('/campaigns')}
          />
        ) : null}
        {collect ? (
          <ListRow icon="wallet" label={i.t('nav.collect')} onPress={() => router.push('/to-collect')} />
        ) : null}
        <ListRow
          first={!agenda}
          icon="user"
          label={i.t('mobile.profile')}
          onPress={() => router.push('/profile')}
        />
      </ListGroup>

      <SectionTitle>{i.t('mobile.appearance')}</SectionTitle>
      <View style={s.pad}>
        <Text variant="label">{i.t('mobile.language')}</Text>
        <Segmented
          label={i.t('mobile.language')}
          value={i.locale}
          onChange={(l) => {
            usePrefs.getState().setLocale(l);
            savePref({ locale: l });
          }}
          options={[
            { key: 'en', label: 'English' },
            { key: 'ar', label: 'عربي' },
          ]}
        />
        <Text variant="label">{i.t('mobile.theme')}</Text>
        <Segmented
          label={i.t('mobile.theme')}
          value={theme}
          onChange={(t) => {
            usePrefs.getState().setTheme(t);
            savePref({ theme: t });
          }}
          options={[
            { key: 'system', label: i.t('mobile.themeSystem') },
            { key: 'light', label: i.t('mobile.themeLight') },
            { key: 'dark', label: i.t('mobile.themeDark') },
          ]}
        />
      </View>

      <View style={{ height: space.xl }} />
      <ListGroup>
        <ListRow
          first
          danger
          icon="logout"
          label={i.t('common.signOut')}
          onPress={async () => {
            const ok = await confirm({
              title: i.t('mobile.signOutTitle'),
              body: i.t('mobile.signOutBody'),
              confirm: i.t('common.signOut'),
              cancel: i.t('common.cancel'),
              destructive: true,
            });
            if (ok) await useAuth.getState().signOut();
          }}
        />
      </ListGroup>
      <View style={s.foot}>
        <Logo size={20} ring={c.lineStrong} face={c.lineStrong} />
        <Text variant="small" tone="muted">
          {i.t('mobile.appName')}
        </Text>
      </View>
    </ScrollView>
  );
}

function initials(name?: string) {
  if (!name) return '';
  const parts = name.trim().split(/\s+/);
  return (
    (parts[0]?.[0] ?? '') + (parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? '') : '')
  ).toUpperCase();
}

const s = StyleSheet.create({
  me: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    margin: space.lg,
    marginBottom: 0,
    padding: space.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 14,
  },
  avatar: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center' },
  pad: { paddingHorizontal: space.lg, gap: space.sm },
  foot: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
    marginTop: space.xl,
  },
});

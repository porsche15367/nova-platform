import { fmtTime, fmtWeekday, type LeadSummary } from '@nova/shared';
import { FlashList } from '@shopify/flash-list';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { memo, useMemo, useState } from 'react';
import { Linking, Pressable, RefreshControl, StyleSheet, View } from 'react-native';
import { agendaItems } from '@/features/leads/agenda-items';
import { telLink, want } from '@/features/leads/lead-text';
import { api, errorText } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { useMe } from '@/lib/me';
import { space, TAP } from '@/lib/theme';
import { usePullRefresh } from '@/lib/use-pull-refresh';
import { useColors } from '@/lib/use-theme';
import { StateView } from '@/ui/bits';
import { ChipRow } from '@/ui/choice';
import { Icon } from '@/ui/icon';
import { Text } from '@/ui/text';

/** A day's callbacks and meetings: a salesman's own, or the team's for a manager. Today opens with what is late. */
export default function Agenda() {
  const c = useColors();
  const i = useI18n();
  const me = useMe().data;
  /** Empty for today, so the screen moves on by itself after midnight. */
  const [day, setDay] = useState('');
  const q = useQuery({
    queryKey: ['leads', 'agenda', day],
    queryFn: () => api.leads.agenda(day || undefined),
    refetchInterval: 60_000,
    placeholderData: keepPreviousData,
  });
  const pull = usePullRefresh(() => q.refetch());
  const a = q.data;
  const data = useMemo(() => (a ? agendaItems(i, a) : []), [a, i]);
  if (!a)
    return (
      <StateView
        loading={q.isLoading}
        error={q.error ? errorText(q.error, i.t('common.error')) : null}
        onRetry={() => void q.refetch()}
      />
    );
  return (
    <View style={{ flex: 1 }}>
      <View style={[s.days, { borderBottomColor: c.line, backgroundColor: c.ground }]}>
        <ChipRow
          label={i.t('agenda.pickDay')}
          value={day || a.today}
          onChange={(d) => setDay(d === a.today ? '' : d)}
          options={a.days.map((d) => ({
            key: d.day,
            label: d.day === a.today ? i.t('common.today') : fmtWeekday(d.day, i.locale),
            count: d.n,
          }))}
        />
      </View>
      <FlashList
        data={data}
        style={q.isPlaceholderData ? { opacity: 0.5 } : undefined}
        keyExtractor={(it) => it.key}
        getItemType={(it) => it.kind}
        refreshControl={<RefreshControl {...pull} tintColor={c.action} colors={[c.action]} />}
        contentContainerStyle={{ paddingBottom: space.xl }}
        renderItem={({ item }) =>
          item.kind === 'lead' ? (
            <AgendaRow lead={item.lead} late={item.late} own={item.lead.holder?.id === me?.id} />
          ) : item.kind === 'head' ? (
            <View style={[s.head, { backgroundColor: item.late ? c.clockSoft : c.sunken }]}>
              <Text variant="smallStrong" tone={item.late ? 'clock' : 'ink'} accessibilityRole="header">
                {item.text}
              </Text>
              {item.hint ? (
                <Text variant="small" tone={item.late ? 'clock' : 'muted'}>
                  {item.hint}
                </Text>
              ) : null}
            </View>
          ) : (
            <Text tone="muted" align="center" style={s.note}>
              {item.text}
            </Text>
          )
        }
      />
    </View>
  );
}

/** One callback or meeting: when, with whom and what they want. Opens the lead; your own can be called at once. */
const AgendaRow = memo(function AgendaRow({
  lead: l,
  late,
  own,
}: {
  lead: LeadSummary;
  late: boolean;
  own: boolean;
}) {
  const c = useColors();
  const i = useI18n();
  const meeting = l.status === 'MEETING';
  const at = meeting ? l.meetingAt : l.callbackAt;
  const what = [
    i.t(meeting ? 'agenda.meeting' : 'agenda.call'),
    meeting && l.meetingPlace ? i.t(`meetings.places.${l.meetingPlace}`) : null,
    own ? null : l.holder?.name,
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <View style={[s.row, { backgroundColor: c.surface, borderBottomColor: c.line }]}>
      <Pressable
        onPress={() => router.push({ pathname: '/lead/[id]', params: { id: l.id } })}
        android_ripple={{ color: c.sunken }}
        accessibilityRole="button"
        style={({ pressed }) => [s.open, pressed && { backgroundColor: c.sunken }]}
      >
        <View style={[s.icon, { backgroundColor: meeting ? c.actionSoft : c.sunken }]}>
          <Icon name={meeting ? 'handshake' : 'phone'} size={18} color={meeting ? c.action : c.inkMuted} />
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <Text variant="smallStrong" tabular tone={late ? 'clock' : 'ink'}>
            {late ? i.dt(at) : fmtTime(at, i.locale)}
          </Text>
          <Text variant="bodyStrong" numberOfLines={1}>
            {l.client.name}
          </Text>
          <Text variant="small" numberOfLines={1}>
            {want(i, l)}
          </Text>
          <Text variant="small" tone="muted" numberOfLines={1}>
            {what}
          </Text>
        </View>
      </Pressable>
      {own ? (
        <Pressable
          onPress={() => void Linking.openURL(telLink(l.client.phone))}
          android_ripple={{ color: c.sunken, borderless: true }}
          style={s.call}
          accessibilityRole="button"
          accessibilityLabel={i.t('leads.callName', { name: l.client.name })}
        >
          <Icon name="phone" size={22} color={c.action} />
        </Pressable>
      ) : null}
    </View>
  );
});

const s = StyleSheet.create({
  days: { paddingVertical: space.sm, borderBottomWidth: StyleSheet.hairlineWidth },
  head: { paddingHorizontal: space.lg, paddingVertical: space.sm },
  note: { padding: space.lg },
  row: { flexDirection: 'row', alignItems: 'center', borderBottomWidth: StyleSheet.hairlineWidth },
  open: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space.md,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
  },
  icon: { width: 36, height: 36, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  call: { width: 56, minHeight: TAP, alignItems: 'center', justifyContent: 'center' },
});

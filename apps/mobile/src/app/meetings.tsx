import { MEETING_WINDOWS, type LeadSummary, type MeetingWindow } from '@nova/shared';
import { FlashList } from '@shopify/flash-list';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { memo, useCallback, useMemo, useState } from 'react';
import { Pressable, RefreshControl, StyleSheet, View } from 'react-native';
import { want } from '@/features/leads/lead-text';
import { api, errorText } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { useMe } from '@/lib/me';
import { space } from '@/lib/theme';
import { usePullRefresh } from '@/lib/use-pull-refresh';
import { useColors } from '@/lib/use-theme';
import { StateView } from '@/ui/bits';
import { ChipRow } from '@/ui/choice';
import { Icon } from '@/ui/icon';
import { Text } from '@/ui/text';

/**
 * Booked meetings, soonest first: a salesman's own, or everyone's below a manager. Past ones wait under
 * "Waiting for a result" until the salesman opens the lead and records what happened.
 */
export default function Meetings() {
  const c = useColors();
  const i = useI18n();
  const me = useMe().data;
  const params = useLocalSearchParams<{ when?: string }>();
  const [when, setWhen] = useState<MeetingWindow>(
    () => MEETING_WINDOWS.find((w) => w === params.when) ?? 'TODAY',
  );
  const counts = useQuery({
    queryKey: ['leads', 'meeting-counts'],
    queryFn: () => api.leads.meetingCounts(),
    refetchInterval: 60_000,
  });
  const list = useInfiniteQuery({
    queryKey: ['leads', 'meetings', when],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => api.leads.list({ view: 'meetings', when, limit: 50, cursor: pageParam }),
    getNextPageParam: (p) => p.nextCursor ?? undefined,
    refetchInterval: 60_000,
  });
  const pull = usePullRefresh(() => Promise.all([list.refetch(), counts.refetch()]));
  const items = useMemo(() => list.data?.pages.flatMap((p) => p.items) ?? [], [list.data]);
  const open = useCallback((id: string) => router.push({ pathname: '/lead/[id]', params: { id } }), []);
  return (
    <FlashList
      data={items}
      keyExtractor={(l) => l.id}
      contentInsetAdjustmentBehavior="automatic"
      ListHeaderComponent={
        <View style={s.head}>
          <ChipRow
            label={i.t('meetings.title')}
            value={when}
            onChange={setWhen}
            options={MEETING_WINDOWS.map((w) => ({
              key: w,
              label: i.t(`meetings.when.${w}`),
              count: counts.data?.[w],
              muted: counts.data?.[w] === 0,
            }))}
          />
        </View>
      }
      renderItem={({ item }) => <MeetingRow lead={item} own={item.holder?.id === me?.id} onOpen={open} />}
      onEndReached={() => {
        if (list.hasNextPage && !list.isFetchingNextPage) void list.fetchNextPage();
      }}
      refreshControl={<RefreshControl {...pull} tintColor={c.action} colors={[c.action]} />}
      ListEmptyComponent={
        <StateView
          icon="handshake"
          loading={list.isLoading}
          error={list.error ? errorText(list.error, i.t('common.error')) : null}
          onRetry={() => void list.refetch()}
          empty={i.t(`meetings.empty.${when}`)}
        />
      }
      ListFooterComponent={list.isFetchingNextPage ? <StateView loading /> : null}
    />
  );
}

const MeetingRow = memo(function MeetingRow({
  lead,
  own,
  onOpen,
}: {
  lead: LeadSummary;
  own: boolean;
  onOpen: (id: string) => void;
}) {
  const c = useColors();
  const i = useI18n();
  return (
    <Pressable
      onPress={() => onOpen(lead.id)}
      android_ripple={{ color: c.sunken }}
      style={({ pressed }) => [
        s.row,
        { backgroundColor: pressed ? c.sunken : c.surface, borderBottomColor: c.line },
      ]}
      accessibilityRole="button"
    >
      <View style={s.main}>
        <Text variant="small" tone="action">
          {[i.dt(lead.meetingAt), lead.meetingPlace ? i.t(`meetings.places.${lead.meetingPlace}`) : null]
            .filter(Boolean)
            .join(' · ')}
        </Text>
        <Text variant="bodyStrong" numberOfLines={1}>
          {lead.client.name}
        </Text>
        <Text variant="small" tone="muted" numberOfLines={1}>
          {want(i, lead)}
        </Text>
        {!own && lead.holder ? (
          <Text variant="small" tone="muted" numberOfLines={1}>
            {[lead.holder.name, lead.team?.name].filter(Boolean).join(' · ')}
          </Text>
        ) : null}
      </View>
      <Icon name="chevron" rotate={-90} size={18} color={c.lineStrong} />
    </Pressable>
  );
});

const s = StyleSheet.create({
  head: { paddingVertical: space.md },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: 72,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  main: { flex: 1, gap: 2 },
});

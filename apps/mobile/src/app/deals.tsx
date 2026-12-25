import { reservationState, valueGap, type DealItem } from '@nova/shared';
import { FlashList } from '@shopify/flash-list';
import { useInfiniteQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { memo, useMemo } from 'react';
import { Pressable, RefreshControl, StyleSheet, View } from 'react-native';
import { localDay, ReservationEnd } from '@/features/deals/reservation';
import { api, errorText } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { space } from '@/lib/theme';
import { useColors } from '@/lib/use-theme';
import { Badge, ltr, StateView } from '@/ui/bits';
import { Text } from '@/ui/text';
import { usePullRefresh } from '@/lib/use-pull-refresh';

/** Reservations and done deals the salesman closed, and where Finance is with each. */
export default function MyDeals() {
  const c = useColors();
  const i = useI18n();
  const list = useInfiniteQuery({
    queryKey: ['deals', 'mine'],
    initialPageParam: { page: 1, asOf: undefined as string | undefined },
    queryFn: ({ pageParam }) =>
      api.deals.list({ mine: true, page: pageParam.page, asOf: pageParam.asOf, limit: 30 }),
    getNextPageParam: (p) => (p.items.length < p.limit ? undefined : { page: p.page + 1, asOf: p.asOf }),
  });
  const pull = usePullRefresh(() => list.refetch());
  const items = useMemo(() => list.data?.pages.flatMap((p) => p.items) ?? [], [list.data]);
  return (
    <FlashList
      data={items}
      keyExtractor={(d) => d.id}
      contentInsetAdjustmentBehavior="automatic"
      ListHeaderComponent={
        <Text variant="small" tone="muted" style={{ padding: space.lg }}>
          {i.t('myDeals.subtitle')}
        </Text>
      }
      renderItem={({ item }) => <DealRow d={item} />}
      onEndReached={() => {
        if (list.hasNextPage && !list.isFetchingNextPage) void list.fetchNextPage();
      }}
      refreshControl={<RefreshControl {...pull} tintColor={c.action} colors={[c.action]} />}
      ListEmptyComponent={
        <StateView
          icon="building"
          loading={list.isLoading}
          error={list.error ? errorText(list.error, i.t('common.error')) : null}
          onRetry={() => void list.refetch()}
          empty={i.t('common.noData')}
        />
      }
    />
  );
}

const DealRow = memo(function DealRow({ d }: { d: DealItem }) {
  const c = useColors();
  const i = useI18n();
  const gap = valueGap(d.value, d.listPrice);
  const tone =
    d.financeStatus === 'COLLECTED'
      ? [c.positiveSoft, c.positive]
      : d.financeStatus === 'CANCELLED'
        ? [c.sunken, c.inkMuted]
        : d.financeStatus === 'IN_REVIEW'
          ? [c.clockSoft, c.clockInk]
          : [c.actionSoft, c.action];
  return (
    <Pressable
      onPress={() => router.push({ pathname: '/deal/[id]', params: { id: d.id } })}
      android_ripple={{ color: c.sunken }}
      style={({ pressed }) => [
        s.row,
        { backgroundColor: pressed ? c.sunken : c.surface, borderBottomColor: c.line },
      ]}
      accessibilityRole="button"
    >
      <View style={{ flex: 1, gap: 2 }}>
        <Text variant="bodyStrong">{d.client.name}</Text>
        <Text variant="small">{`${i.t(`actions.${d.kind}`)} · ${ltr(d.unit)}${d.project ? ` · ${d.project}` : ''}`}</Text>
        <Text variant="small" tone="muted">
          {i.dt(d.createdAt)}
        </Text>
        {/* Its end still matters: a reservation Finance hasn't cancelled or collected on. */}
        {d.expiresOn && reservationState(d, localDay()) ? <ReservationEnd expiresOn={d.expiresOn} /> : null}
        {d.reservations.map((r) => (
          <Text key={r.id} variant="small" tone="muted">
            {i.t('deals.reservedOn', { at: i.dt(r.createdAt), value: i.money(r.value) })}
          </Text>
        ))}
        <Text variant="small" tone={d.planStatus === 'RETURNED' ? 'urgent' : 'muted'}>
          {`${i.t('plans.pick')}: ${i.t(`plans.status.${d.planStatus}`)}`}
        </Text>
      </View>
      <View style={{ alignItems: 'flex-end', gap: 4 }}>
        <Text variant="bodyStrong" tabular>{`${i.money(d.value)} ${i.t('common.egp')}`}</Text>
        {gap !== null ? (
          <Text variant="small" tone="clock" align="right" style={{ maxWidth: 140 }}>
            {i.t(gap < 0 ? 'gap.below' : 'gap.above', { n: Math.abs(gap) })}
          </Text>
        ) : null}
        <Badge label={i.t(`finance.${d.financeStatus}`)} bg={tone[0]!} fg={tone[1]!} />
      </View>
    </Pressable>
  );
});

const s = StyleSheet.create({
  row: {
    flexDirection: 'row',
    gap: space.md,
    padding: space.lg,
    borderBottomWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
  },
});

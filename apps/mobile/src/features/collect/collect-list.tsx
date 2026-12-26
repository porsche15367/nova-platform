import { COLLECT_VIEWS, type CollectView } from '@nova/shared';
import { FlashList } from '@shopify/flash-list';
import { useInfiniteQuery } from '@tanstack/react-query';
import { router, Stack } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { RefreshControl, StyleSheet, View } from 'react-native';
import { CheckInBar } from '@/features/hr/check-in';
import { api, errorText } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { space } from '@/lib/theme';
import { useDebounced } from '@/lib/use-debounced';
import { usePullRefresh } from '@/lib/use-pull-refresh';
import { useColors } from '@/lib/use-theme';
import { StateView } from '@/ui/bits';
import { ChipRow } from '@/ui/choice';
import { CollectRow } from './collect-row';
import { useCollectSummary } from './use-collect';

/** The accountant's work list: clients whose payment to the developer is due, the ones coming up, and plans not checked. */
export function CollectList() {
  const c = useColors();
  const i = useI18n();
  const [view, setView] = useState<CollectView>('now');
  const [q, setQ] = useState('');
  const query = useDebounced(q.trim(), 300);
  const sum = useCollectSummary();
  const list = useInfiniteQuery({
    queryKey: ['collect', 'list', view, query],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      api.collections.list({ view, q: query || undefined, limit: 50, cursor: pageParam }),
    getNextPageParam: (p) => p.nextCursor ?? undefined,
  });
  const pull = usePullRefresh(() => Promise.all([list.refetch(), sum.refetch()]));
  // Pages go by position, so a deal that moved between two pages can come twice.
  const items = useMemo(() => {
    const seen = new Map(list.data?.pages.flatMap((p) => p.items).map((d) => [d.dealId, d]));
    return [...seen.values()];
  }, [list.data]);
  const open = useCallback((id: string) => router.push({ pathname: '/to-collect/[id]', params: { id } }), []);
  return (
    <>
      <Stack.Screen
        options={{
          headerSearchBarOptions: {
            placeholder: i.t('collect.search'),
            onChangeText: (e) => setQ(e.nativeEvent.text),
            onCancelButtonPress: () => setQ(''),
            hideWhenScrolling: false,
            tintColor: c.action,
            textColor: c.ink,
          },
        }}
      />
      <FlashList
        data={items}
        keyExtractor={(d) => d.dealId}
        contentInsetAdjustmentBehavior="automatic"
        ListHeaderComponent={
          <>
            <CheckInBar />
            <View style={s.head}>
              <ChipRow
                label={i.t('collect.title')}
                value={view}
                onChange={setView}
                options={COLLECT_VIEWS.map((v) => ({
                  key: v,
                  label: i.t(`collect.view.${v}`),
                  count: sum.data?.[v],
                }))}
              />
            </View>
          </>
        }
        renderItem={({ item }) => <CollectRow d={item} onOpen={open} />}
        onEndReached={() => {
          if (list.hasNextPage && !list.isFetchingNextPage) void list.fetchNextPage();
        }}
        refreshControl={<RefreshControl {...pull} tintColor={c.action} colors={[c.action]} />}
        ListEmptyComponent={
          <StateView
            icon="calendar"
            loading={list.isLoading}
            error={list.error ? errorText(list.error, i.t('common.error')) : null}
            onRetry={() => void list.refetch()}
            empty={i.t(query ? 'collect.noMatch' : `collect.empty.${view}`)}
          />
        }
        ListFooterComponent={list.isFetchingNextPage ? <StateView loading /> : null}
      />
    </>
  );
}

const s = StyleSheet.create({ head: { paddingVertical: space.md } });

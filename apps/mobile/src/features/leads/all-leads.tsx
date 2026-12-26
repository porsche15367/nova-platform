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
import { useColors } from '@/lib/use-theme';
import { StateView } from '@/ui/bits';
import { Segmented } from '@/ui/choice';
import { LeadRow } from './lead-row';
import { usePullRefresh } from '@/lib/use-pull-refresh';

type View_ = 'all' | 'overdue';

/** For managers: every lead they can see (their team, unit or company, as the server decides), or one campaign's, with who has it. */
export function AllLeads({ campaignId }: { campaignId?: string }) {
  const c = useColors();
  const i = useI18n();
  const [which, setWhich] = useState<View_>('all');
  const [q, setQ] = useState('');
  const query = useDebounced(q.trim(), 300);
  const list = useInfiniteQuery({
    queryKey: ['leads', 'all', which, query, campaignId],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      api.leads.list({ view: which, q: query || undefined, campaignId, limit: 50, cursor: pageParam }),
    getNextPageParam: (p) => p.nextCursor ?? undefined,
    refetchInterval: 30_000,
  });
  const pull = usePullRefresh(() => list.refetch());
  const leads = useMemo(() => list.data?.pages.flatMap((p) => p.items) ?? [], [list.data]);
  const open = useCallback((id: string) => router.push({ pathname: '/lead/[id]', params: { id } }), []);
  return (
    <>
      <Stack.Screen
        options={{
          headerSearchBarOptions: {
            placeholder: i.t('leads.searchMine'),
            onChangeText: (e) => setQ(e.nativeEvent.text),
            onCancelButtonPress: () => setQ(''),
            hideWhenScrolling: false,
            tintColor: c.action,
            textColor: c.ink,
          },
        }}
      />
      <FlashList
        data={leads}
        keyExtractor={(l) => l.id}
        contentInsetAdjustmentBehavior="automatic"
        ListHeaderComponent={
          <>
            <CheckInBar />
            <View style={s.head}>
              <Segmented
                label={i.t('common.status')}
                value={which}
                onChange={setWhich}
                options={[
                  { key: 'all', label: i.t('common.all') },
                  { key: 'overdue', label: i.t('manage.overdueNow') },
                ]}
              />
            </View>
          </>
        }
        renderItem={({ item }) => <LeadRow lead={item} onOpen={open} showHolder />}
        onEndReached={() => {
          if (list.hasNextPage && !list.isFetchingNextPage) void list.fetchNextPage();
        }}
        refreshControl={<RefreshControl {...pull} tintColor={c.action} colors={[c.action]} />}
        ListEmptyComponent={
          <StateView
            loading={list.isLoading}
            error={list.error ? errorText(list.error, i.t('common.error')) : null}
            onRetry={() => void list.refetch()}
            empty={query ? i.t('leads.noMatch') : i.t('common.noData')}
          />
        }
        ListFooterComponent={list.isFetchingNextPage ? <StateView loading /> : null}
      />
    </>
  );
}

const s = StyleSheet.create({ head: { padding: space.lg } });

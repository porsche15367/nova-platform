import type { LeadSummary, MyLeadCountBlock, MyLeadFilters } from '@nova/shared';
import { FlashList } from '@shopify/flash-list';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { router, Stack } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { CheckInBar } from '@/features/hr/check-in';
import { api, errorText } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { usePrefs, type LeadType, type StatusKey } from '@/lib/prefs';
import { radius, space } from '@/lib/theme';
import { useDebounced } from '@/lib/use-debounced';
import { useColors } from '@/lib/use-theme';
import { StateView } from '@/ui/bits';
import { Button } from '@/ui/button';
import { ChipRow, Segmented, type Option } from '@/ui/choice';
import { Icon } from '@/ui/icon';
import { useSheet } from '@/ui/sheet';
import { Text } from '@/ui/text';
import { FiltersSheet } from './filters-sheet';
import { LeadRow } from './lead-row';
import { usePullRefresh } from '@/lib/use-pull-refresh';

const PAGE = 50;
const STATUS_CHIPS: StatusKey[] = [
  'needs',
  'open',
  'NEW',
  'CALL_BACK',
  'INTERESTED',
  'MEETING',
  'NOT_REACHABLE',
  'RESERVATION',
  'closed',
];

type Item = { kind: 'today' } | { kind: 'filters' } | { kind: 'lead'; lead: LeadSummary };

function statusCount(b: MyLeadCountBlock | undefined, st: StatusKey) {
  if (!b) return undefined;
  if (st === 'needs') return b.needsAction;
  if (st === 'open') return b.open;
  if (st === 'closed') return b.closed;
  return b.byStatus[st];
}

/**
 * The salesman's own leads: today's targets, then the lead type and status chips pinned while the list scrolls,
 * with search in the header and Filters in a sheet. The view is remembered on the phone.
 */
export function MyLeads() {
  const c = useColors();
  const i = useI18n();
  const view = usePrefs((s) => s.leadView);
  const setView = usePrefs((s) => s.setLeadView);
  const [q, setQ] = useState('');
  const query = useDebounced(q.trim(), 300);
  const filters = useMemo<MyLeadFilters>(
    () => ({
      q: query || undefined,
      propertyType: view.propertyType,
      source: view.source,
      assigned: view.assigned,
    }),
    [query, view.propertyType, view.source, view.assigned],
  );
  const activeFilters = [view.propertyType, view.source, view.assigned].filter(Boolean).length;
  const sheet = useSheet();

  const counts = useQuery({
    queryKey: ['counts', filters],
    queryFn: () => api.leads.counts(filters),
    refetchInterval: 30_000,
  });
  const list = useInfiniteQuery({
    queryKey: ['leads', 'mine', view.type, view.status, filters],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => {
      const st = view.status;
      return api.leads.list({
        view: 'myLeads',
        kind: view.type === 'ALL' ? undefined : view.type,
        status: st === 'needs' || st === 'open' || st === 'closed' ? undefined : st,
        needsAction: st === 'needs' || undefined,
        open: st === 'open' || undefined,
        closed: st === 'closed' || undefined,
        limit: PAGE,
        cursor: pageParam,
        ...filters,
      });
    },
    getNextPageParam: (p) => p.nextCursor ?? undefined,
    refetchInterval: 30_000,
  });
  const pull = usePullRefresh(() => Promise.all([list.refetch(), counts.refetch()]));

  const block = counts.data?.[view.type];
  const typeOptions: Option<LeadType>[] = (['ALL', 'FRESH', 'COLD'] as const).map((k) => ({
    key: k,
    label: i.t(`leads.type${k}`),
    count: counts.data?.[k]?.open,
  }));
  const statusOptions: Option<StatusKey>[] = STATUS_CHIPS.filter(
    (st) => st !== 'needs' || (block?.needsAction ?? 0) > 0,
  ).map((st) => {
    const n = statusCount(block, st);
    const label =
      st === 'needs'
        ? i.t('leads.needsAction')
        : st === 'open'
          ? i.t('leads.allOpen')
          : st === 'closed'
            ? i.t('leads.closed')
            : i.t(`actions.${st}`);
    return { key: st, label, count: n, urgent: st === 'needs', muted: st === 'closed' || n === 0 };
  });
  // If Needs action now empties while it's picked, fall back to All open.
  const status = view.status === 'needs' && block && block.needsAction === 0 ? 'open' : view.status;

  const leads = useMemo(() => list.data?.pages.flatMap((p) => p.items) ?? [], [list.data]);
  const data = useMemo<Item[]>(
    () => [{ kind: 'today' }, { kind: 'filters' }, ...leads.map((lead) => ({ kind: 'lead' as const, lead }))],
    [leads],
  );
  const open = useCallback((id: string) => router.push({ pathname: '/lead/[id]', params: { id } }), []);

  const filtersBar = (
    <View style={[s.bar, { backgroundColor: c.ground, borderBottomColor: c.line }]}>
      <View style={s.pad}>
        <Segmented
          label={i.t('leads.typeLabel')}
          options={typeOptions}
          value={view.type}
          onChange={(type) => setView({ type })}
        />
      </View>
      <ChipRow
        label={i.t('leads.statusLabel')}
        options={statusOptions}
        value={status}
        onChange={(st) => setView({ status: st })}
      />
    </View>
  );

  const empty = list.isLoading
    ? null
    : list.error
      ? null
      : query || activeFilters
        ? i.t('leads.noMatch')
        : i.t('leads.empty');

  return (
    <>
      <Stack.Screen
        options={{
          headerSearchBarOptions: {
            placeholder: i.t('leads.searchMine'),
            onChangeText: (e) => setQ(e.nativeEvent.text),
            onCancelButtonPress: () => setQ(''),
            hideWhenScrolling: false,
            autoCapitalize: 'none',
            tintColor: c.action,
            textColor: c.ink,
            headerIconColor: c.inkMuted,
          },
          headerRight: () => (
            <Pressable
              onPress={sheet.open}
              hitSlop={8}
              style={s.headerBtn}
              accessibilityRole="button"
              accessibilityLabel={
                activeFilters ? i.t('leads.filtersN', { n: activeFilters }) : i.t('leads.filters')
              }
            >
              <Icon name="filter" size={22} color={c.action} />
              {activeFilters ? (
                <View style={[s.dot, { backgroundColor: c.action }]}>
                  <Text variant="chip" tone="onAction" tabular>
                    {String(activeFilters)}
                  </Text>
                </View>
              ) : null}
            </Pressable>
          ),
        }}
      />
      <FlashList
        data={data}
        keyExtractor={(it) => (it.kind === 'lead' ? it.lead.id : it.kind)}
        getItemType={(it) => it.kind}
        stickyHeaderIndices={[1]}
        contentInsetAdjustmentBehavior="automatic"
        renderItem={({ item }) =>
          item.kind === 'today' ? (
            <>
              <CheckInBar />
              <TodayStrip callbacks={counts.data?.callbacks} />
            </>
          ) : item.kind === 'filters' ? (
            filtersBar
          ) : (
            <LeadRow lead={item.lead} onOpen={open} />
          )
        }
        onEndReached={() => {
          if (list.hasNextPage && !list.isFetchingNextPage) void list.fetchNextPage();
        }}
        onEndReachedThreshold={0.5}
        refreshControl={<RefreshControl {...pull} tintColor={c.action} colors={[c.action]} />}
        ListFooterComponent={
          <View style={s.footer}>
            {list.isLoading || list.error || empty ? (
              <StateView
                loading={list.isLoading}
                error={list.error ? errorText(list.error, i.t('common.error')) : null}
                onRetry={() => void list.refetch()}
                empty={leads.length ? null : empty}
              />
            ) : null}
            {list.isFetchingNextPage ? <StateView loading /> : null}
            {!leads.length && (query || activeFilters) ? (
              <Button
                kind="ghost"
                label={i.t('leads.clearAll')}
                onPress={() => usePrefs.getState().resetLeadFilters()}
              />
            ) : null}
          </View>
        }
      />
      <FiltersSheet ref={sheet.ref} onDone={sheet.close} />
    </>
  );
}

/** Today's targets, in one strip that scrolls sideways. */
function TodayStrip({ callbacks }: { callbacks?: number }) {
  const c = useColors();
  const i = useI18n();
  const perf = useQuery({ queryKey: ['perf', 'me'], queryFn: () => api.performance.me() });
  const p = perf.data;
  // The same key as the Agenda screen, so it opens filled in.
  const agenda = useQuery({ queryKey: ['leads', 'agenda', ''], queryFn: () => api.leads.agenda() });
  const planned = agenda.data?.days[0]?.n;
  const booked = useQuery({
    queryKey: ['leads', 'meeting-counts'],
    queryFn: () => api.leads.meetingCounts(),
    refetchInterval: 60_000,
  }).data;
  const late = !!booked?.LATE;
  const cards: Array<{ label: string; value: string; done?: boolean }> = [
    {
      label: i.t('leads.interestedToday'),
      value: p ? `${p.today.interested} / ${p.target.interestedPerDay}` : '—',
      done: !!p && p.today.interested >= p.target.interestedPerDay,
    },
    {
      label: i.t('leads.meetingsWeek'),
      value: p ? `${p.week.meeting} / ${p.target.meetingsPerWeek}` : '—',
      done: !!p && p.week.meeting >= p.target.meetingsPerWeek,
    },
    { label: i.t('leads.callbacksToday'), value: callbacks != null ? String(callbacks) : '—' },
  ];
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.strip}>
      <Pressable
        onPress={() => router.push('/agenda')}
        android_ripple={{ color: c.sunken }}
        style={({ pressed }) => [
          s.card,
          { backgroundColor: pressed ? c.sunken : c.surface, borderColor: c.line },
        ]}
        accessibilityRole="button"
        accessibilityLabel={
          planned != null
            ? `${i.t('agenda.title')}: ${i.t('agenda.count', { n: planned })}`
            : i.t('agenda.title')
        }
      >
        <Text variant="small" tone="action" numberOfLines={1}>
          {i.t('agenda.title')}
        </Text>
        <View style={s.cardLine}>
          <Text variant="title" tabular tone={agenda.data?.lateTotal ? 'clock' : 'ink'}>
            {planned != null ? String(planned) : '—'}
          </Text>
          <Icon name="chevron" rotate={-90} size={18} color={c.lineStrong} />
        </View>
      </Pressable>
      {late || booked?.TODAY ? (
        <Pressable
          onPress={() => router.push({ pathname: '/meetings', params: { when: late ? 'LATE' : 'TODAY' } })}
          style={[
            s.card,
            { backgroundColor: late ? c.clockSoft : c.surface, borderColor: late ? c.clockSoft : c.line },
          ]}
          accessibilityRole="button"
          accessibilityLabel={`${i.t('meetings.title')}, ${i.t(`meetings.when.${late ? 'LATE' : 'TODAY'}`)}: ${late ? booked?.LATE : booked?.TODAY}`}
        >
          <Text variant="small" tone={late ? 'clock' : 'muted'} numberOfLines={1}>
            {`${i.t('meetings.title')} · ${i.t(`meetings.when.${late ? 'LATE' : 'TODAY'}`)}`}
          </Text>
          <Text variant="title" tabular tone={late ? 'clock' : 'ink'}>
            {String(late ? booked?.LATE : booked?.TODAY)}
          </Text>
        </Pressable>
      ) : null}
      {cards.map((k) => (
        <View
          key={k.label}
          style={[s.card, { backgroundColor: c.surface, borderColor: c.line }]}
          accessible
          accessibilityLabel={`${k.label}: ${k.value}`}
        >
          <Text variant="small" tone="muted" numberOfLines={1}>
            {k.label}
          </Text>
          <Text variant="title" tabular tone={k.done ? 'positive' : 'ink'}>
            {k.value}
          </Text>
        </View>
      ))}
    </ScrollView>
  );
}

const s = StyleSheet.create({
  bar: {
    gap: space.sm,
    paddingTop: space.sm,
    paddingBottom: space.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  pad: { paddingHorizontal: space.lg },
  strip: { gap: space.sm, padding: space.lg, paddingBottom: space.sm },
  card: {
    minWidth: 150,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.panel,
    padding: space.md,
    gap: 2,
  },
  cardLine: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  footer: { paddingBottom: space.xl },
  headerBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  dot: {
    position: 'absolute',
    top: 4,
    end: 2,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
});

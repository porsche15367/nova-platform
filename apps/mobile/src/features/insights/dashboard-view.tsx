import { LEAD_STATUSES, type Dashboard, type PerformanceRow } from '@nova/shared';
import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { api, errorText } from '@/lib/api';
import { useI18n, type I18n } from '@/lib/i18n';
import { usePullRefresh } from '@/lib/use-pull-refresh';
import { radius, space } from '@/lib/theme';
import { useColors } from '@/lib/use-theme';
import { SectionTitle, StateView } from '@/ui/bits';
import { Icon } from '@/ui/icon';
import { Bars, StatTiles, type Tile } from '@/ui/stat-tiles';
import { Text } from '@/ui/text';
import { ListGroup, ListRow } from '@/ui/list-row';
import { LeadRow } from '@/features/leads/lead-row';

export type Scope = 'TEAM' | 'SALES_UNIT' | 'COMPANY';

/** The numbers for a team, a sales unit or the company: the same as the web's dashboards. */
export function DashboardView({ scope, id }: { scope: Scope; id?: string }) {
  const c = useColors();
  const i = useI18n();
  const q = useQuery({
    queryKey: ['perf', 'dashboard', scope, id ?? 'mine'],
    queryFn: () => api.performance.dashboard(scope, id),
    refetchInterval: 60_000,
  });
  const pull = usePullRefresh(() => q.refetch());
  const d = q.data;
  if (!d)
    return (
      <StateView
        loading={q.isLoading}
        error={q.error ? errorText(q.error, i.t('common.error')) : null}
        onRetry={() => void q.refetch()}
      />
    );
  const funnel = LEAD_STATUSES.map((st) => ({
    label: i.t(`actions.${st}`),
    value: d.funnel[st] ?? 0,
  })).filter((r) => r.value > 0);
  // For the company, the campaigns screen shows the channels with far more than a count.
  const sources = (scope === 'COMPANY' ? [] : [...d.bySource])
    .sort((a, b) => b.leads - a.leads)
    .map((r) => ({ label: i.t(`sources.${r.source}`), value: r.leads }));
  const drill = d.rows.some((r) => r.kind === 'TEAM' || r.kind === 'SALES_UNIT');
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={{ paddingBottom: space.xl }}
      refreshControl={<RefreshControl {...pull} tintColor={c.action} colors={[c.action]} />}
    >
      <StatTiles tiles={totalsTiles(i, d.totals, d.deals)} />
      {scope === 'COMPANY' ? (
        <ListGroup>
          <ListRow
            first
            icon="megaphone"
            label={i.t('campaigns.insights.title')}
            onPress={() => router.push('/campaigns')}
          />
        </ListGroup>
      ) : null}
      {d.rows.length ? (
        <>
          <SectionTitle>
            {d.rows[0]!.kind === 'SALES_UNIT'
              ? i.t('manage.units')
              : d.rows[0]!.kind === 'TEAM'
                ? i.t('manage.teams')
                : i.t('common.salesman')}
          </SectionTitle>
          <View style={[s.list, { backgroundColor: c.surface, borderColor: c.line }]}>
            {d.rows.map((r, k) => (
              <PersonRow key={r.id} row={r} first={k === 0} drill={drill} />
            ))}
          </View>
        </>
      ) : null}
      {d.overdueLeads.length ? (
        <>
          <SectionTitle>{i.t('manage.overdueNow')}</SectionTitle>
          <View style={[s.list, { backgroundColor: c.surface, borderColor: c.line }]}>
            {d.overdueLeads.map((l) => (
              <LeadRow
                key={l.id}
                lead={l}
                showHolder
                onOpen={(lid) => router.push({ pathname: '/lead/[id]', params: { id: lid } })}
              />
            ))}
          </View>
        </>
      ) : null}
      {funnel.length ? (
        <>
          <SectionTitle>{i.t('manage.funnel')}</SectionTitle>
          <Bars rows={funnel} />
        </>
      ) : null}
      {sources.length ? (
        <>
          <SectionTitle>{i.t('manage.bySource')}</SectionTitle>
          <Bars rows={sources} />
        </>
      ) : null}
    </ScrollView>
  );
}

export function totalsTiles(i: I18n, t: PerformanceRow, deals: Dashboard['deals']): Tile[] {
  return [
    {
      label: i.t('manage.interestedToday'),
      value: String(t.today.interested),
      hint: i.t('perf.perDay', { n: t.target.interestedPerDay }),
      pct: t.today.interested / Math.max(1, t.target.interestedPerDay),
    },
    {
      label: i.t('manage.meetingsWeek'),
      value: String(t.week.meeting),
      hint: i.t('perf.perWeek', { n: t.target.meetingsPerWeek }),
      pct: t.week.meeting / Math.max(1, t.target.meetingsPerWeek),
    },
    {
      label: i.t('manage.dealsMonth'),
      value: String(deals.doneDeals + deals.reservations),
      hint: `${i.money(deals.value)} ${i.t('common.egp')}`,
    },
    {
      label: i.t('manage.overdueNow'),
      value: String(t.overdue),
      tone: t.overdue ? 'urgent' : undefined,
      hint:
        t.avgResponseMinutes != null
          ? `${i.t('manage.avgResponse')}: ${i.dur(t.avgResponseMinutes)}`
          : undefined,
    },
  ];
}

/** A team, unit or salesman: today's interested against target, overdue, and a way in for teams and units. */
function PersonRow({ row, first, drill }: { row: PerformanceRow; first: boolean; drill: boolean }) {
  const c = useColors();
  const i = useI18n();
  const canOpen = drill && (row.kind === 'TEAM' || row.kind === 'SALES_UNIT');
  const summary = `${i.t('manage.interestedToday')} ${row.today.interested}/${row.target.interestedPerDay} · ${i.t('manage.meetingsWeek')} ${row.week.meeting}`;
  return (
    <Pressable
      disabled={!canOpen}
      onPress={() =>
        router.push({ pathname: '/insights/view', params: { scope: row.kind, id: row.id, name: row.name } })
      }
      android_ripple={{ color: c.sunken }}
      style={({ pressed }) => [
        s.row,
        !first && { borderTopColor: c.line, borderTopWidth: StyleSheet.hairlineWidth },
        pressed && { backgroundColor: c.sunken },
      ]}
      accessibilityRole={canOpen ? 'button' : undefined}
      accessibilityLabel={`${row.name}. ${summary}. ${i.t('manage.overdue')} ${row.overdue}`}
    >
      <View style={{ flex: 1, gap: 2 }}>
        <Text variant="bodyStrong" numberOfLines={1}>
          {row.name}
        </Text>
        <Text variant="small" tone="muted" numberOfLines={2}>
          {summary}
        </Text>
      </View>
      {row.overdue ? (
        <Text variant="small" tone="urgent" tabular>
          {`${i.t('manage.overdue')} ${row.overdue}`}
        </Text>
      ) : null}
      {canOpen ? <Icon name="chevron" rotate={-90} size={18} color={c.inkMuted} /> : null}
    </Pressable>
  );
}

const s = StyleSheet.create({
  list: {
    marginHorizontal: space.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.panel,
    overflow: 'hidden',
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm, padding: space.md, minHeight: 56 },
});

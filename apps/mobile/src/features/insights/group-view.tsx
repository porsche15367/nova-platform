import type { GroupCompany } from '@nova/shared';
import { useQuery } from '@tanstack/react-query';
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { api, errorText } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { usePullRefresh } from '@/lib/use-pull-refresh';
import { radius, space } from '@/lib/theme';
import { useColors } from '@/lib/use-theme';
import { SectionTitle, StateView } from '@/ui/bits';
import { StatTiles } from '@/ui/stat-tiles';
import { Text } from '@/ui/text';

/** The CEO's view: every company's numbers side by side, with the group's totals on top. */
export function GroupView() {
  const c = useColors();
  const i = useI18n();
  const q = useQuery({
    queryKey: ['perf', 'group'],
    queryFn: () => api.performance.group(),
    refetchInterval: 60_000,
  });
  const pull = usePullRefresh(() => q.refetch());
  const rows = q.data;
  if (!rows)
    return (
      <StateView
        loading={q.isLoading}
        error={q.error ? errorText(q.error, i.t('common.error')) : null}
        onRetry={() => void q.refetch()}
      />
    );
  const sum = (f: (r: GroupCompany) => number) => rows.reduce((s, r) => s + f(r), 0);
  const interested = sum((r) => r.today.interested);
  const target = sum((r) => r.target.interestedPerDay);
  const overdue = sum((r) => r.overdue);
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={{ paddingBottom: space.xl }}
      refreshControl={<RefreshControl {...pull} tintColor={c.action} colors={[c.action]} />}
    >
      <StatTiles
        tiles={[
          {
            label: i.t('manage.leads'),
            value: i.num(sum((r) => r.leadsThisMonth)),
            hint: i.t('common.month'),
          },
          {
            label: i.t('manage.interestedToday'),
            value: String(interested),
            hint: `${i.t('manage.target')} ${target}`,
            pct: interested / Math.max(1, target),
          },
          {
            label: i.t('manage.dealsMonth'),
            value: String(sum((r) => r.deals.doneDeals + r.deals.reservations)),
            hint: `${i.money(sum((r) => r.deals.value))} ${i.t('common.egp')}`,
          },
          { label: i.t('manage.overdueNow'), value: String(overdue), tone: overdue ? 'urgent' : undefined },
        ]}
      />
      <SectionTitle>{i.t('manage.companies')}</SectionTitle>
      <View style={[s.list, { backgroundColor: c.surface, borderColor: c.line }]}>
        {rows.map((r, k) => (
          <View
            key={r.id}
            style={[s.row, k > 0 && { borderTopColor: c.line, borderTopWidth: StyleSheet.hairlineWidth }]}
            accessible
          >
            <View style={s.head}>
              <Text variant="bodyStrong" numberOfLines={1} style={{ flex: 1 }}>
                {r.name}
              </Text>
              {r.overdue ? (
                <Text variant="small" tone="urgent" tabular>
                  {`${i.t('manage.overdue')} ${r.overdue}`}
                </Text>
              ) : null}
            </View>
            <Text variant="small" tone="muted">
              {`${i.t('manage.headcount')} ${r.headcount} · ${i.t('manage.leads')} ${i.num(r.leadsThisMonth)} · ${i.t('manage.interestedToday')} ${r.today.interested}/${r.target.interestedPerDay}`}
            </Text>
            <Text variant="small" tone="muted">
              {`${i.t('manage.meetingsWeek')} ${r.week.meeting}/${r.target.meetingsPerWeek} · ${i.t('manage.dealsMonth')} ${r.deals.doneDeals + r.deals.reservations} · ${i.money(r.deals.value)} ${i.t('common.egp')}`}
            </Text>
            {r.bestCampaign ? (
              <Text variant="small" tone="muted">
                {`${i.t('campaigns.insights.best')}: ${r.bestCampaign.name}`}
              </Text>
            ) : null}
            {r.avgResponseMinutes != null ? (
              <Text variant="small" tone="muted">
                {`${i.t('manage.avgResponse')} ${i.dur(r.avgResponseMinutes)}`}
              </Text>
            ) : null}
          </View>
        ))}
      </View>
    </ScrollView>
  );
}

const s = StyleSheet.create({
  list: {
    marginHorizontal: space.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.panel,
    overflow: 'hidden',
  },
  row: { padding: space.md, gap: 2 },
  head: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
});

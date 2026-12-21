import { averageResponseMinutes } from '@nova/shared';
import { useQuery } from '@tanstack/react-query';
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { api, errorText } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { radius, space } from '@/lib/theme';
import { useColors } from '@/lib/use-theme';
import { InfoList, SectionTitle, StateView } from '@/ui/bits';
import { Text } from '@/ui/text';

/** The salesman's own numbers, counted from their actions, with their rank in the team. */
export default function Performance() {
  const c = useColors();
  const i = useI18n();
  const q = useQuery({ queryKey: ['perf', 'me'], queryFn: () => api.performance.me() });
  const p = q.data;
  if (!p)
    return (
      <StateView
        loading={q.isLoading}
        error={q.error ? errorText(q.error, i.t('common.error')) : null}
        onRetry={() => void q.refetch()}
      />
    );
  const avg = averageResponseMinutes(p.month);
  const tiles: Array<{ label: string; value: string; target?: string; pct?: number }> = [
    {
      label: i.t('leads.interestedToday'),
      value: String(p.today.interested),
      target: i.t('perf.perDay', { n: p.target.interestedPerDay }),
      pct: p.today.interested / Math.max(1, p.target.interestedPerDay),
    },
    {
      label: i.t('leads.meetingsWeek'),
      value: String(p.week.meeting),
      target: i.t('perf.perWeek', { n: p.target.meetingsPerWeek }),
      pct: p.week.meeting / Math.max(1, p.target.meetingsPerWeek),
    },
    { label: i.t('perf.rank'), value: p.teamRank ? `${p.teamRank} / ${p.teamSize}` : '—' },
    { label: i.t('perf.avgResponse'), value: avg != null ? i.dur(avg) : '—' },
  ];
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={{ paddingBottom: space.xl }}
      refreshControl={
        <RefreshControl
          refreshing={q.isRefetching}
          onRefresh={() => void q.refetch()}
          tintColor={c.action}
          colors={[c.action]}
        />
      }
    >
      <View style={s.grid}>
        {tiles.map((t) => (
          <View
            key={t.label}
            style={[s.tile, { backgroundColor: c.surface, borderColor: c.line }]}
            accessible
            accessibilityLabel={`${t.label}: ${t.value}${t.target ? `, ${t.target}` : ''}`}
          >
            <Text variant="small" tone="muted">
              {t.label}
            </Text>
            <Text variant="title" tabular tone={t.pct != null && t.pct >= 1 ? 'positive' : 'ink'}>
              {t.value}
            </Text>
            {t.target ? (
              <>
                <Text variant="small" tone="muted">
                  {t.target}
                </Text>
                <View style={[s.track, { backgroundColor: c.sunken }]}>
                  <View
                    style={[
                      s.fill,
                      {
                        width: `${Math.min(1, t.pct ?? 0) * 100}%`,
                        backgroundColor: (t.pct ?? 0) >= 1 ? c.positive : c.action,
                      },
                    ]}
                  />
                </View>
              </>
            ) : null}
          </View>
        ))}
      </View>
      <SectionTitle>{i.t('perf.breakdown')}</SectionTitle>
      <View style={{ paddingHorizontal: space.lg }}>
        <InfoList
          rows={[
            [i.t('actions.INTERESTED'), String(p.month.interested)],
            [i.t('actions.MEETING'), String(p.month.meeting)],
            [i.t('actions.CALL_BACK'), String(p.month.callBack)],
            [i.t('actions.NOT_REACHABLE'), String(p.month.notReachable)],
            [i.t('actions.NOT_INTERESTED'), String(p.month.notInterested)],
            [i.t('actions.RESERVATION'), String(p.month.reservation)],
            [i.t('actions.DONE_DEAL'), String(p.month.doneDeal)],
          ]}
        />
      </View>
    </ScrollView>
  );
}

const s = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, padding: space.lg },
  tile: {
    flexGrow: 1,
    flexBasis: '45%',
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.panel,
    padding: space.md,
    gap: 2,
  },
  track: { height: 6, borderRadius: 3, overflow: 'hidden', marginTop: 6 },
  fill: { height: 6, borderRadius: 3 },
});

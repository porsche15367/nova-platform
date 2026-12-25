import { conversionPct } from '@nova/shared';
import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import {
  campaignKey,
  funnelRows,
  lostRows,
  PERIODS,
  useCampaignStats,
  type Period,
} from '@/features/insights/campaign-stats';
import { errorText } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { radius, space } from '@/lib/theme';
import { usePullRefresh } from '@/lib/use-pull-refresh';
import { useColors } from '@/lib/use-theme';
import { SectionTitle, StateView } from '@/ui/bits';
import { ChipRow } from '@/ui/choice';
import { Icon } from '@/ui/icon';
import { Bars } from '@/ui/stat-tiles';
import { Text } from '@/ui/text';

/** What marketing brings in, for the CEO, the GM and sales directors: the web's campaign panel for a phone. */
export default function Campaigns() {
  const c = useColors();
  const i = useI18n();
  const [period, setPeriod] = useState<Period>('month');
  const q = useCampaignStats(period);
  const pull = usePullRefresh(() => q.refetch());
  const d = q.data;
  const lost = d ? lostRows(i, d.totals) : [];
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={{ paddingBottom: space.xl }}
      refreshControl={<RefreshControl {...pull} tintColor={c.action} colors={[c.action]} />}
    >
      <View style={s.head}>
        <ChipRow
          label={i.t('mobile.period')}
          value={period}
          onChange={setPeriod}
          options={PERIODS.map((p) => ({
            key: p,
            label: i.t(p === 'month' ? 'common.month' : `mobile.${p}`),
          }))}
        />
        <Text variant="small" tone="muted" style={s.hint}>
          {i.t('campaigns.insights.hint')}
        </Text>
      </View>
      {!d || !d.totals.leads ? (
        <StateView
          icon="megaphone"
          loading={q.isLoading}
          error={q.error ? errorText(q.error, i.t('common.error')) : null}
          onRetry={() => void q.refetch()}
          empty={i.t('campaigns.insights.empty')}
        />
      ) : (
        <>
          <SectionTitle>{i.t('campaigns.insights.funnel')}</SectionTitle>
          <Bars rows={funnelRows(i, d.totals)} />
          <SectionTitle>{i.t('campaigns.insights.top')}</SectionTitle>
          <View style={[s.list, { backgroundColor: c.surface, borderColor: c.line }]}>
            {d.campaigns.map((x, k) => (
              <Pressable
                key={campaignKey(x)}
                onPress={() =>
                  router.push({ pathname: '/campaigns/[id]', params: { id: campaignKey(x), period } })
                }
                android_ripple={{ color: c.sunken }}
                style={({ pressed }) => [
                  s.row,
                  k > 0 && { borderTopColor: c.line, borderTopWidth: StyleSheet.hairlineWidth },
                  pressed && { backgroundColor: c.sunken },
                ]}
                accessibilityRole="button"
              >
                <View style={{ flex: 1, gap: 2 }}>
                  <Text variant="bodyStrong">{x.campaign?.name ?? i.t('campaigns.none')}</Text>
                  <Text variant="small" tone="muted">
                    {`${i.t('campaigns.insights.leads')} ${x.leads} · ${i.t('campaigns.insights.interested')} ${x.interested} · ${i.t('campaigns.insights.deals')} ${x.doneDeals} (${conversionPct(x)}%)`}
                  </Text>
                </View>
                <Icon name="chevron" rotate={-90} size={18} color={c.lineStrong} />
              </Pressable>
            ))}
          </View>
          <SectionTitle>{i.t('campaigns.insights.channels')}</SectionTitle>
          <Bars rows={d.channels.map((x) => ({ label: i.t(`sources.${x.channel}`), value: x.leads }))} />
          {lost.length ? (
            <>
              <SectionTitle>{i.t('campaigns.insights.lost')}</SectionTitle>
              <Bars rows={lost} />
            </>
          ) : null}
        </>
      )}
    </ScrollView>
  );
}

const s = StyleSheet.create({
  head: { paddingTop: space.md, gap: space.md },
  hint: { paddingHorizontal: space.lg },
  list: {
    marginHorizontal: space.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.panel,
    overflow: 'hidden',
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm, padding: space.md, minHeight: 56 },
});

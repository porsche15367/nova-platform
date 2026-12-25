import { conversionPct } from '@nova/shared';
import { router, useLocalSearchParams } from 'expo-router';
import { ScrollView, View } from 'react-native';
import {
  campaignKey,
  funnelRows,
  lostRows,
  PERIODS,
  useCampaignStats,
} from '@/features/insights/campaign-stats';
import { errorText } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { space } from '@/lib/theme';
import { InfoList, SectionTitle, StateView } from '@/ui/bits';
import { Button } from '@/ui/button';
import { Bars } from '@/ui/stat-tiles';
import { Text } from '@/ui/text';

/** One campaign: its leads through to done deals, what it cost, and why clients said no. */
export default function Campaign() {
  const i = useI18n();
  const { id, period } = useLocalSearchParams<{ id: string; period?: string }>();
  const p = PERIODS.find((x) => x === period) ?? 'month';
  const q = useCampaignStats(p);
  const x = q.data?.campaigns.find((k) => campaignKey(k) === id);
  if (!x)
    return (
      <StateView
        icon="megaphone"
        loading={q.isLoading}
        error={q.error ? errorText(q.error, i.t('common.error')) : null}
        onRetry={() => void q.refetch()}
        empty={i.t('campaigns.insights.empty')}
      />
    );
  const name = x.campaign?.name ?? i.t('campaigns.none');
  const lost = lostRows(i, x);
  const egp = (n: number | null) => (n ? `${i.num(n)} ${i.t('common.egp')}` : '—');
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={{ paddingBottom: space.xl }}
    >
      <View style={{ padding: space.lg, paddingBottom: 0, gap: 4 }}>
        <Text variant="title">{name}</Text>
        <Text variant="small" tone="muted">
          {[
            x.campaign ? i.t(`sources.${x.campaign.channel}`) : null,
            x.campaign ? i.t(`campaigns.status.${x.campaign.status}`) : null,
            i.t(p === 'month' ? 'common.month' : `mobile.${p}`),
          ]
            .filter(Boolean)
            .join(' · ')}
        </Text>
      </View>
      <SectionTitle>{i.t('campaigns.insights.funnel')}</SectionTitle>
      <Bars rows={funnelRows(i, x)} />
      <View style={{ padding: space.lg, gap: space.sm }}>
        <InfoList
          rows={[
            [i.t('campaigns.insights.conversion'), `${conversionPct(x)}%`],
            [i.t('campaigns.insights.value'), egp(x.dealValue)],
            [
              i.t('campaigns.insights.firstCall'),
              x.avgFirstResponseMinutes != null ? i.dur(x.avgFirstResponseMinutes) : '—',
            ],
            [i.t('campaigns.insights.budget'), egp(x.budget)],
            [i.t('campaigns.insights.costLead'), egp(x.costPerLead)],
            [i.t('campaigns.insights.costDeal'), egp(x.costPerDeal)],
          ]}
        />
        <Text variant="small" tone="muted">
          {i.t('campaigns.insights.costHint')}
        </Text>
        <Button
          kind="secondary"
          label={i.t('mobile.showItsLeads')}
          onPress={() => router.push({ pathname: '/campaigns/leads', params: { id, name } })}
        />
      </View>
      {lost.length ? (
        <>
          <SectionTitle>{i.t('campaigns.insights.lost')}</SectionTitle>
          <Bars rows={lost} />
        </>
      ) : null}
    </ScrollView>
  );
}

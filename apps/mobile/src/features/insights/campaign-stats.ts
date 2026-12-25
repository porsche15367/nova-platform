import { LOST_REASONS, type CampaignCounts, type CampaignStats } from '@nova/shared';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import type { I18n } from '@/lib/i18n';

export const PERIODS = ['month', 'lastMonth', 'last90'] as const;
export type Period = (typeof PERIODS)[number];

const day = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** The first and last day of a period, both included. */
export function periodDays(p: Period, now = new Date()): { from: string; to: string } {
  const y = now.getFullYear();
  const m = now.getMonth();
  if (p === 'lastMonth') return { from: day(new Date(y, m - 1, 1)), to: day(new Date(y, m, 0)) };
  if (p === 'last90') return { from: day(new Date(y, m, now.getDate() - 89)), to: day(now) };
  return { from: day(new Date(y, m, 1)), to: day(now) };
}

export function useCampaignStats(period: Period) {
  const { from, to } = periodDays(period);
  return useQuery({
    queryKey: ['perf', 'campaigns', from, to],
    queryFn: () => api.campaigns.insights({ from, to }),
  });
}

/** Its id, or NONE for the leads that came from no campaign. */
export const campaignKey = (c: CampaignStats) => c.campaign?.id ?? 'NONE';

const FUNNEL = [
  ['leads', 'leads'],
  ['interested', 'interested'],
  ['meetings', 'meetings'],
  ['reservations', 'reservations'],
  ['doneDeals', 'deals'],
] as const;

/** From lead to done deal, each step with its share of the leads. */
export const funnelRows = (i: I18n, c: CampaignCounts) =>
  FUNNEL.map(([k, word]) => ({
    label: i.t(`campaigns.insights.${word}`),
    value: c[k],
    hint:
      k === 'leads'
        ? undefined
        : i.t('campaigns.insights.ofLeads', { p: c.leads ? Math.round((c[k] / c.leads) * 100) : 0 }),
  }));

/** Why clients said no, most common first. */
export const lostRows = (i: I18n, c: CampaignCounts) =>
  LOST_REASONS.map((r) => ({ label: i.t(`lost.reasons.${r}`), value: c.lost[r] ?? 0 }))
    .filter((r) => r.value)
    .sort((a, b) => b.value - a.value);

'use client';
import { LEAD_ACTIONS } from '@nova/shared';
import { api, useApi } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { ACTION_KEY } from '@/lib/keys';
import { PageHeader, Panel, PanelTitle, Stat } from '@/components/ui';
import { BarList } from '@/components/charts';

export default function MyPerformancePage() {
  const { t } = useT();
  const { data: p } = useApi(['perf', 'me'], () => api.performance.me());
  if (!p) return <PageHeader title={t('perf.title')} subtitle={t('common.loading')} />;
  return (
    <>
      <PageHeader title={t('perf.title')} subtitle={t('perf.subtitle')} />
      <section className="grid grid-cols-4 gap-4 max-lg:grid-cols-2">
        <Stat
          label={t('leads.interestedToday')}
          value={p.today.interested}
          of={p.target.interestedPerDay}
          progress={p.today.interested / Math.max(1, p.target.interestedPerDay)}
          tone={p.today.interested >= p.target.interestedPerDay ? 'positive' : undefined}
          hint={t('perf.perDay', { n: p.target.interestedPerDay })}
        />
        <Stat
          label={t('leads.meetingsWeek')}
          value={p.week.meeting}
          of={p.target.meetingsPerWeek}
          progress={p.week.meeting / Math.max(1, p.target.meetingsPerWeek)}
          tone={p.week.meeting >= p.target.meetingsPerWeek ? 'positive' : undefined}
          hint={t('perf.perWeek', { n: p.target.meetingsPerWeek })}
        />
        <Stat label={t('perf.deals')} value={p.month.doneDeal} hint={`${t('perf.reservations')}: ${p.month.reservation}`} />
        <Stat
          label={t('perf.rank')}
          value={p.teamRank ?? '—'}
          of={p.teamSize || undefined}
          hint={p.avgResponseMinutes != null ? `${t('perf.avgResponse')}: ${p.avgResponseMinutes} ${t('common.min')}` : undefined}
        />
      </section>
      <Panel>
        <PanelTitle>{t('perf.breakdown')}</PanelTitle>
        <div className="p-5">
          <BarList items={LEAD_ACTIONS.map((a) => ({ label: t(`actions.${a}`), value: p.month[ACTION_KEY[a]] }))} />
        </div>
      </Panel>
    </>
  );
}

'use client';
import { api, useApi } from '@/lib/api';
import { fmtMoney, fmtNumber, useT } from '@/lib/i18n';
import { Empty, PageHeader, Panel, Progress, Stat, Table } from '@/components/ui';

export default function GroupPage() {
  const { t } = useT();
  const { data } = useApi(['dashboard', 'group'], () => api.performance.group(), { refreshInterval: 60_000 });
  const sum = (f: (r: NonNullable<typeof data>[number]) => number) => (data ?? []).reduce((s, r) => s + f(r), 0);
  return (
    <>
      <PageHeader title={t('manage.groupTitle')} subtitle={t('manage.companies')} />
      <section className="grid grid-cols-4 gap-4 max-lg:grid-cols-2">
        <Stat label={t('manage.leads')} value={fmtNumber(sum((r) => r.leadsThisMonth))} hint={t('common.month')} />
        <Stat label={t('manage.interestedToday')} value={sum((r) => r.today.interested)} of={sum((r) => r.target.interestedPerDay)} />
        <Stat label={t('manage.dealsMonth')} value={sum((r) => r.deals.doneDeals + r.deals.reservations)} hint={`${fmtMoney(sum((r) => r.deals.value))} ${t('common.egp')}`} />
        <Stat label={t('manage.overdueNow')} value={sum((r) => r.overdue)} tone={sum((r) => r.overdue) ? 'urgent' : undefined} />
      </section>
      <Panel className="overflow-hidden">
        {!data ? (
          <Empty>{t('common.loading')}</Empty>
        ) : (
          <Table>
            <thead>
              <tr>
                <th>{t('common.company')}</th>
                <th>{t('manage.headcount')}</th>
                <th>{t('manage.leads')}</th>
                <th>{t('manage.interestedToday')}</th>
                <th>{t('manage.meetingsWeek')}</th>
                <th>{t('manage.dealsMonth')}</th>
                <th>{t('manage.value')}</th>
                <th>{t('manage.overdue')}</th>
                <th>{t('manage.avgResponse')}</th>
              </tr>
            </thead>
            <tbody>
              {data.map((r) => (
                <tr key={r.id}>
                  <td className="font-semibold">{r.name}</td>
                  <td>{r.headcount}</td>
                  <td>{fmtNumber(r.leadsThisMonth)}</td>
                  <td>
                    <Progress value={r.today.interested} target={r.target.interestedPerDay} />
                  </td>
                  <td>
                    <Progress value={r.week.meeting} target={r.target.meetingsPerWeek} />
                  </td>
                  <td>{r.deals.doneDeals + r.deals.reservations}</td>
                  <td>{fmtMoney(r.deals.value)}</td>
                  <td className={r.overdue ? 'font-semibold text-urgent' : ''}>{r.overdue}</td>
                  <td>{r.avgResponseMinutes != null ? `${r.avgResponseMinutes} ${t('common.min')}` : '—'}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Panel>
    </>
  );
}

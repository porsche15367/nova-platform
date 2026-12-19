'use client';
import Link from 'next/link';
import { LEAD_STATUSES, type Dashboard, type LeadStage } from '@nova/shared';
import { api, useApi } from '@/lib/api';
import { fmtMoney, fmtNumber, useT } from '@/lib/i18n';
import { useSession } from '@/lib/session';
import { BarList } from './charts';
import { ResponseClock } from './clock';
import { useLeadText } from './lead-bits';
import { MoveLead } from './move-lead';
import { Empty, PageHeader, Panel, PanelTitle, Progress, Stat, Table } from './ui';

const DRILL: Record<string, string | null> = { SALESMAN: null, TEAM: '/team', SALES_UNIT: '/unit', COMPANY: null };

/** Team leader, sales manager and GM dashboards share one layout: each layer sees the people it manages. */
export function DashboardView({ scope, id, title }: { scope: 'TEAM' | 'SALES_UNIT' | 'COMPANY'; id?: string; title: string }) {
  const { t } = useT();
  const s = useSession();
  const { data: d, error } = useApi(['dashboard', scope, id ?? ''], () => api.performance.dashboard(scope, id), { refreshInterval: 60_000 });
  const holdStage: LeadStage | null = scope === 'TEAM' ? 'TEAM_LEADER' : scope === 'SALES_UNIT' ? 'SALES_MANAGER' : null;

  if (error) return <PageHeader title={title} subtitle={t('common.error')} />;
  if (!d) return <PageHeader title={title} subtitle={t('common.loading')} />;
  const tot = d.totals;
  return (
    <>
      <PageHeader title={d.scope.name} subtitle={title} />
      <section className="grid grid-cols-4 gap-4 max-lg:grid-cols-2">
        <Stat
          label={t('manage.interestedToday')}
          value={tot.today.interested}
          of={tot.target.interestedPerDay}
          progress={tot.today.interested / Math.max(1, tot.target.interestedPerDay)}
          tone={tot.today.interested >= tot.target.interestedPerDay ? 'positive' : undefined}
        />
        <Stat
          label={t('manage.meetingsWeek')}
          value={tot.week.meeting}
          of={tot.target.meetingsPerWeek}
          progress={tot.week.meeting / Math.max(1, tot.target.meetingsPerWeek)}
          tone={tot.week.meeting >= tot.target.meetingsPerWeek ? 'positive' : undefined}
        />
        <Stat
          label={t('manage.dealsMonth')}
          value={d.deals.doneDeals + d.deals.reservations}
          hint={`${t('actions.DONE_DEAL')} ${d.deals.doneDeals} · ${t('actions.RESERVATION')} ${d.deals.reservations} · ${fmtMoney(d.deals.value)} ${t('common.egp')}`}
        />
        <Stat
          label={t('manage.overdueNow')}
          value={tot.overdue}
          tone={tot.overdue ? 'urgent' : undefined}
          hint={tot.avgResponseMinutes != null ? `${t('manage.avgResponse')}: ${tot.avgResponseMinutes} ${t('common.min')}` : undefined}
        />
      </section>

      {holdStage && s.has(scope === 'TEAM' ? 'TEAM_LEADER' : 'SALES_MANAGER') && <ToAssign stage={holdStage} />}

      {d.overdueLeads.length > 0 && <Overdue d={d} />}

      <Panel className="overflow-hidden">
        <PanelTitle>{scope === 'TEAM' ? t('common.salesman') : scope === 'SALES_UNIT' ? t('manage.teams') : t('manage.units')}</PanelTitle>
        <Table>
          <thead>
            <tr>
              <th>{t('manage.name')}</th>
              {scope !== 'TEAM' && <th>{t('manage.headcount')}</th>}
              <th>{t('manage.interestedToday')}</th>
              <th>{t('manage.meetingsWeek')}</th>
              <th>{t('manage.dealsMonth')}</th>
              <th>{t('manage.openFresh')}</th>
              <th>{t('manage.overdue')}</th>
              <th>{t('manage.avgResponse')}</th>
            </tr>
          </thead>
          <tbody>
            {d.rows.map((r) => {
              const href = DRILL[r.kind];
              return (
                <tr key={r.id}>
                  <td className="font-semibold">{href ? <Link href={`${href}?id=${r.id}`} className="text-action">{r.name}</Link> : r.name}</td>
                  {scope !== 'TEAM' && <td>{r.headcount}</td>}
                  <td>
                    <Progress value={r.today.interested} target={r.target.interestedPerDay} />
                  </td>
                  <td>
                    <Progress value={r.week.meeting} target={r.target.meetingsPerWeek} />
                  </td>
                  <td>
                    {r.month.doneDeal}
                    <span className="text-ink-muted"> + {r.month.reservation}</span>
                  </td>
                  <td>{r.openFresh}</td>
                  <td className={r.overdue ? 'font-semibold text-urgent' : ''}>{r.overdue}</td>
                  <td>{r.avgResponseMinutes != null ? `${r.avgResponseMinutes} ${t('common.min')}` : '—'}</td>
                </tr>
              );
            })}
          </tbody>
        </Table>
        {!d.rows.length && <Empty>{t('common.noData')}</Empty>}
      </Panel>

      <div className="grid grid-cols-2 gap-6 max-lg:grid-cols-1">
        <Panel>
          <PanelTitle>{t('manage.funnel')}</PanelTitle>
          <div className="p-5">
            <BarList items={LEAD_STATUSES.map((st) => ({ label: t(`actions.${st}`), value: d.funnel[st] }))} />
          </div>
        </Panel>
        <Panel className="overflow-hidden">
          <PanelTitle>{t('manage.bySource')}</PanelTitle>
          <Table>
            <thead>
              <tr>
                <th>{t('common.source')}</th>
                <th>{t('manage.leads')}</th>
                <th>{t('manage.interested')}</th>
                <th>{t('manage.deals')}</th>
              </tr>
            </thead>
            <tbody>
              {d.bySource.map((b) => (
                <tr key={b.source}>
                  <td>{t(`sources.${b.source}`)}</td>
                  <td>{fmtNumber(b.leads)}</td>
                  <td>
                    {b.interested}
                    <span className="ms-1 text-xs text-ink-muted">{b.leads ? Math.round((b.interested / b.leads) * 100) : 0}%</span>
                  </td>
                  <td>{b.deals}</td>
                </tr>
              ))}
            </tbody>
          </Table>
          {!d.bySource.length && <Empty>{t('common.noData')}</Empty>}
        </Panel>
      </div>
    </>
  );
}

function ToAssign({ stage }: { stage: LeadStage }) {
  const { t } = useT();
  const txt = useLeadText();
  const { data } = useApi(['leads', 'mine', stage], () => api.leads.list({ view: 'mine', stage }), { refreshInterval: 30_000 });
  return (
    <Panel className="overflow-hidden">
      <PanelTitle aside={<span className="text-[13px] text-ink-muted">{data?.length ?? 0}</span>}>{t('manage.toAssign')}</PanelTitle>
      {!data?.length ? (
        <Empty>{t('common.noData')}</Empty>
      ) : (
        <Table>
          <tbody>
            {data.map((l) => (
              <tr key={l.id}>
                <td>
                  <Link href={`/lead/${l.id}`} className="font-semibold text-ink">
                    {l.client.name}
                  </Link>
                  <span className="block text-[13px] text-ink-muted">
                    {txt.want(l)} · {txt.source(l)}
                  </span>
                </td>
                <td>{l.clockDeadline && <ResponseClock deadline={l.clockDeadline} assignedAt={l.assignedAt} />}</td>
                <td>
                  <MoveLead leadId={l.id} mode="assign" compact />
                </td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </Panel>
  );
}

function Overdue({ d }: { d: Dashboard }) {
  const { t } = useT();
  const txt = useLeadText();
  return (
    <Panel className="overflow-hidden border-urgent">
      <PanelTitle>{t('manage.overdueNow')}</PanelTitle>
      <Table>
        <thead>
          <tr>
            <th>{t('common.client')}</th>
            <th>{t('common.holder')}</th>
            <th>{t('common.clock')}</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {d.overdueLeads.map((l) => (
            <tr key={l.id}>
              <td>
                <span className="font-semibold">{l.client.name}</span>
                <span className="block text-[13px] text-ink-muted">{txt.want(l)}</span>
              </td>
              <td>
                {l.holder?.name ?? '—'}
                <span className="block text-xs text-ink-muted">{[l.team?.name, l.salesManager?.name].filter(Boolean).join(' · ')}</span>
              </td>
              <td>
                <ResponseClock deadline={l.clockDeadline} assignedAt={l.assignedAt} />
              </td>
              <td>
                <Link href={`/lead/${l.id}`} className="font-semibold text-urgent">
                  {t('common.moveLead')}
                </Link>
              </td>
            </tr>
          ))}
        </tbody>
      </Table>
    </Panel>
  );
}

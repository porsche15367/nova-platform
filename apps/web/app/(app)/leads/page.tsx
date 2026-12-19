'use client';
import { useEffect, useState } from 'react';
import type { LeadSummary } from '@nova/shared';
import { api, useApi } from '@/lib/api';
import { fmtAgo, fmtDateTime, useT } from '@/lib/i18n';
import { ResponseClock } from '@/components/clock';
import { ActionForm } from '@/components/action-form';
import { useLeadText } from '@/components/lead-bits';
import { Icon } from '@/components/icons';
import { Empty, OutcomeBadge, PageHeader, Panel, Stat, cx } from '@/components/ui';

export default function MyLeadsPage() {
  const { t, locale } = useT();
  const txt = useLeadText();
  const [tab, setTab] = useState<'FRESH' | 'COLD'>('FRESH');
  const [selected, setSelected] = useState<string | null>(null);
  const { data: leads } = useApi(['leads', 'mine', tab], () => api.leads.list({ view: 'mine', kind: tab }), {
    refreshInterval: 30_000,
  });
  const { data: counts } = useApi(['counts'], () => api.leads.counts());
  const { data: perf } = useApi(['perf', 'me'], () => api.performance.me());
  const { data: rules } = useApi(['rules'], () => api.settings.rules());
  const { data: callbacks } = useApi(['leads', 'callbacks'], () => api.leads.list({ view: 'callbacks' }));
  const open = (leads ?? []).filter((l) => !['NOT_INTERESTED', 'DONE_DEAL'].includes(l.status));
  const current = open.find((l) => l.id === selected) ?? open[0] ?? null;

  useEffect(() => {
    if (current && current.id !== selected) setSelected(current.id);
  }, [current, selected]);

  const nextCb = callbacks?.[0];
  return (
    <>
      <PageHeader title={t('leads.title')} subtitle={t('leads.subtitle')} />
      <section className="grid grid-cols-4 gap-4 max-lg:grid-cols-2" aria-label="Today">
        <Stat
          label={t('leads.interestedToday')}
          value={perf?.today.interested ?? '—'}
          of={perf?.target.interestedPerDay}
          progress={perf ? perf.today.interested / Math.max(1, perf.target.interestedPerDay) : 0}
          tone={perf && perf.today.interested >= perf.target.interestedPerDay ? 'positive' : undefined}
          hint={perf && perf.today.interested >= perf.target.interestedPerDay ? t('common.targetMet') : undefined}
        />
        <Stat
          label={t('leads.meetingsWeek')}
          value={perf?.week.meeting ?? '—'}
          of={perf?.target.meetingsPerWeek}
          progress={perf ? perf.week.meeting / Math.max(1, perf.target.meetingsPerWeek) : 0}
          tone={perf && perf.week.meeting >= perf.target.meetingsPerWeek ? 'positive' : undefined}
          hint={perf && perf.week.meeting >= perf.target.meetingsPerWeek ? t('common.targetMet') : undefined}
        />
        <Stat
          label={t('leads.callbacksToday')}
          value={counts?.callbacks ?? '—'}
          tone="clock"
          hint={nextCb ? `${fmtDateTime(nextCb.callbackAt, locale)}, ${nextCb.client.name}` : undefined}
        />
        <Stat
          label={t('leads.avgFirst')}
          value={perf?.avgResponseMinutes != null ? `${perf.avgResponseMinutes} ${t('common.min')}` : '—'}
        />
      </section>

      <div className="flex flex-wrap items-start gap-6">
        <Panel className="min-w-0 flex-[1_1_420px] overflow-hidden" aria-label="Lead list">
          <div role="tablist" aria-label="Lead type" className="flex border-b border-line px-2">
            {(['FRESH', 'COLD'] as const).map((k) => (
              <button
                key={k}
                role="tab"
                aria-selected={tab === k}
                onClick={() => {
                  setTab(k);
                  setSelected(null);
                }}
                className={cx(
                  'h-12 border-b-2 px-3 font-semibold',
                  tab === k ? 'border-action text-action' : 'border-transparent text-ink-muted hover:text-ink',
                )}
              >
                {k === 'FRESH' ? t('leads.fresh') : t('leads.cold')}
                <span
                  className={cx(
                    'ms-1.5 rounded-full px-2 text-xs',
                    k === 'FRESH' ? 'bg-urgent-soft text-urgent' : 'bg-sunken text-ink-muted',
                  )}
                >
                  {k === 'FRESH' ? (counts?.fresh ?? 0) : (counts?.cold ?? 0)}
                </span>
              </button>
            ))}
          </div>
          <div className={cx('px-4 py-2.5 text-[13px]', tab === 'FRESH' ? 'bg-action-soft text-action' : 'bg-sunken text-ink-muted')}>
            {tab === 'FRESH' ? t('leads.freshHint', { n: rules?.clockMinutes ?? 15 }) : t('leads.coldHint')}
          </div>
          {!leads ? (
            <Empty>{t('common.loading')}</Empty>
          ) : !open.length ? (
            <Empty>{t('leads.empty')}</Empty>
          ) : (
            <ul className="m-0 list-none p-0">
              {open.map((l) => (
                <li key={l.id}>
                  <LeadRow lead={l} active={current?.id === l.id} onPick={() => setSelected(l.id)} />
                </li>
              ))}
            </ul>
          )}
        </Panel>

        {current && (
          <Panel className="flex min-w-0 flex-[1.4_1_480px] flex-col gap-5 p-6" aria-labelledby="lead-name">
            <div className="flex flex-wrap items-start gap-3">
              <div className="flex-[1_1_220px]">
                <h2 id="lead-name" className="m-0 text-lg leading-7 font-semibold">
                  {current.client.name}
                </h2>
                <div className="text-ink-muted">
                  <span dir="ltr">{current.client.phone}</span> · {t('leads.assignedBy', { ago: fmtAgo(current.assignedAt, locale) })}
                </div>
              </div>
              <ResponseClock deadline={current.clockDeadline} assignedAt={current.assignedAt} bar={false} />
              <a
                href={`tel:${current.client.phone.replace(/\s/g, '')}`}
                className="inline-flex h-10 items-center gap-2 rounded-lg bg-action px-4 font-semibold text-action-ink no-underline"
              >
                <Icon.phone />
                {t('leads.callClient')}
              </a>
            </div>
            <dl className="m-0 grid grid-cols-3 gap-x-5 gap-y-3 rounded-lg bg-sunken p-4 max-sm:grid-cols-2">
              <Info k={t('leads.lookingFor')} v={current.propertyType ? t(`types.${current.propertyType}`) : '—'} />
              <Info k={t('leads.budget')} v={txt.budget(current)} />
              <Info k={t('common.source')} v={txt.source(current)} />
              <Info k={t('leads.project')} v={current.project ?? '—'} />
              <Info k={t('leads.developer')} v={current.developer ?? '—'} />
              <Info k={t('leads.roomsBaths')} v={`${current.rooms ?? '—'}, ${current.bathrooms ?? '—'}`} />
            </dl>
            {current.note && <p className="m-0 text-ink-muted">{current.note}</p>}
            <ActionForm key={current.id} lead={current} />
          </Panel>
        )}
      </div>
    </>
  );
}

function Info({ k, v }: { k: string; v: string }) {
  return (
    <div>
      <dt className="text-[13px] text-ink-muted">{k}</dt>
      <dd className="m-0 font-semibold">{v}</dd>
    </div>
  );
}

function LeadRow({ lead, active, onPick }: { lead: LeadSummary; active: boolean; onPick: () => void }) {
  const { t, locale } = useT();
  const txt = useLeadText();
  return (
    <button
      onClick={onPick}
      aria-current={active ? 'true' : undefined}
      className={cx(
        'flex w-full items-center gap-3 border-b border-line px-4 py-3 text-start',
        active ? 'bg-action-soft' : 'hover:bg-sunken',
      )}
    >
      <div className="min-w-0 flex-1">
        <div className="font-semibold">{lead.client.name}</div>
        <div className="text-[13px] leading-5 text-ink-muted">{txt.want(lead)}</div>
        <div className="text-xs leading-[18px] text-ink-muted">
          {txt.source(lead)} · {fmtAgo(lead.assignedAt, locale)}
        </div>
      </div>
      {lead.clockDeadline ? (
        <ResponseClock deadline={lead.clockDeadline} assignedAt={lead.assignedAt} />
      ) : lead.status !== 'NEW' ? (
        <OutcomeBadge status={lead.status} />
      ) : (
        <span className="text-xs text-ink-muted">{t('clock.noClock')}</span>
      )}
    </button>
  );
}

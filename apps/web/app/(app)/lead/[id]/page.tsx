'use client';
import { use, useState } from 'react';
import { RECYCLABLE_STATUSES, type LeadEvent } from '@nova/shared';
import { api, useApi } from '@/lib/api';
import { fmtDateTime, useT } from '@/lib/i18n';
import { useSession } from '@/lib/session';
import { ResponseClock } from '@/components/clock';
import { useLeadText } from '@/components/lead-bits';
import { MoveLead } from '@/components/move-lead';
import { Button, Chip, Empty, Notice, OutcomeBadge, PageHeader, Panel, PanelTitle, cx } from '@/components/ui';

export default function LeadHistoryPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { t, locale } = useT();
  const s = useSession();
  const txt = useLeadText();
  const { data: l, error } = useApi(['lead', id], () => api.leads.get(id));
  const { data: rules } = useApi(['rules'], () => api.settings.rules());
  const [panel, setPanel] = useState<'move' | 'recycle' | null>(null);
  if (error) return <PageHeader title={t('history.title')} subtitle={t('common.error')} />;
  if (!l) return <PageHeader title={t('history.title')} subtitle={t('common.loading')} />;

  const canRecycle = RECYCLABLE_STATUSES.includes(l.status) && s.has('CEO', ...(rules?.recycleRoles ?? []));
  const path = (l.history ?? []).filter((e) => ['CREATED', 'ASSIGNED', 'MOVED', 'AUTO_SWITCHED', 'RECYCLED'].includes(e.type));

  return (
    <>
      <PageHeader title={l.client.name} subtitle={`${l.client.phone} · ${t('history.title')}`}>
        {l.history && (
          <div className="flex gap-2">
            <Button variant="move" onClick={() => setPanel(panel === 'move' ? null : 'move')}>
              {t('common.moveLead')}
            </Button>
            {canRecycle && (
              <Button variant="secondary" onClick={() => setPanel(panel === 'recycle' ? null : 'recycle')}>
                {t('common.recycle')}
              </Button>
            )}
          </div>
        )}
      </PageHeader>

      {panel && (
        <Panel className="flex flex-col gap-3 p-5">
          <h2 className="m-0 text-lg font-semibold">{panel === 'move' ? t('history.moveTitle') : t('history.recycleTitle')}</h2>
          <MoveLead leadId={l.id} mode={panel} onDone={() => setPanel(null)} />
        </Panel>
      )}

      <div className="flex flex-wrap items-start gap-6">
        <Panel className="flex min-w-0 flex-[1_1_360px] flex-col gap-4 p-5">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="m-0 flex-1 text-lg font-semibold">{txt.want(l)}</h2>
            <OutcomeBadge status={l.status} />
            <ResponseClock deadline={l.clockDeadline} assignedAt={l.assignedAt} bar={false} />
          </div>
          <dl className="m-0 grid grid-cols-2 gap-x-5 gap-y-3 rounded-lg bg-sunken p-4">
            <Info k={t('leads.budget')} v={txt.budget(l)} />
            <Info k={t('common.source')} v={txt.source(l)} />
            <Info k={t('leads.project')} v={l.project ?? '—'} />
            <Info k={t('leads.developer')} v={l.developer ?? '—'} />
            <Info k={t('leads.roomsBaths')} v={`${l.rooms ?? '—'}, ${l.bathrooms ?? '—'}`} />
            <Info k={t('common.holder')} v={`${l.holder?.name ?? '—'} (${t(`stages.${l.stage}`)})`} />
            <Info k={t('common.team')} v={l.team?.name ?? '—'} />
            <Info k={t('common.salesManager')} v={l.salesManager?.name ?? '—'} />
          </dl>
          {l.note && <p className="m-0 text-ink-muted">{l.note}</p>}
          {l.otherRequests.length > 0 && (
            <div>
              <h3 className="m-0 mb-2 text-[13px] font-medium text-ink-muted">{t('leads.otherRequests')}</h3>
              <ul className="m-0 flex list-none flex-col gap-1 p-0">
                {l.otherRequests.map((o) => (
                  <li key={o.id} className="flex items-center gap-2">
                    <OutcomeBadge status={o.status} />
                    <a href={`/lead/${o.id}`} className="text-action">
                      {o.propertyType ? t(`types.${o.propertyType}`) : t('common.request')}
                    </a>
                    <span className="text-ink-muted">{o.holder?.name}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {path.length > 0 && (
            <div>
              <h3 className="m-0 mb-2 text-[13px] font-medium text-ink-muted">{t('history.path')}</h3>
              <ol className="m-0 flex list-none flex-wrap items-center gap-1 p-0 text-[13px]">
                {path.map((e, i) => (
                  <li key={e.id} className="flex items-center gap-1">
                    {i > 0 && <span aria-hidden="true" className="text-ink-muted rtl:rotate-180">›</span>}
                    <span className={cx('rounded px-1.5', i === path.length - 1 && 'bg-action-soft font-semibold text-action')}>
                      {e.type === 'CREATED' ? e.actor?.name : String(e.data.toName ?? '')}
                    </span>
                  </li>
                ))}
              </ol>
            </div>
          )}
          {!l.history && <Notice>{t('history.hidden')}</Notice>}
        </Panel>

        {l.history && (
          <Panel className="min-w-0 flex-[1.4_1_480px] overflow-hidden">
            <PanelTitle aside={<span className="text-[13px] text-ink-muted">{t('history.fullHint')}</span>}>{t('history.full')}</PanelTitle>
            {!l.history.length ? (
              <Empty>{t('common.noData')}</Empty>
            ) : (
              <ol className="m-0 list-none p-0">
                {l.history.map((e) => (
                  <EventRow key={e.id} e={e} locale={locale} />
                ))}
              </ol>
            )}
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

function EventRow({ e, locale }: { e: LeadEvent; locale: 'en' | 'ar' }) {
  const { t } = useT();
  const d = e.data as Record<string, string | number | null | string[] | undefined>;
  const title = t(`events.${e.type}`, {
    to: String(d.toName ?? ''),
    n: Number(d.minutes ?? 15),
    action: d.action ? t(`actions.${d.action}`) : '',
  });
  const urgent = e.type === 'CLOCK_EXPIRED' || e.type === 'AUTO_SWITCHED';
  const detail = [
    d.reason as string | undefined,
    d.note as string | undefined,
    d.callbackAt ? `${t('leads.callbackDate')}: ${fmtDateTime(String(d.callbackAt), locale)}` : undefined,
    d.minutesToAction != null ? `${d.minutesToAction} ${t('common.min')}` : undefined,
    e.type === 'CLOCK_EXPIRED' && d.holderName ? `${t('common.holder')}: ${d.holderName}` : undefined,
    Array.isArray(d.alerted) ? (d.alerted as string[]).map((r) => t(`roles.${r}`)).join(', ') : undefined,
  ].filter(Boolean);
  return (
    <li className="flex gap-4 border-b border-line px-5 py-3 last:border-b-0">
      <time className="tabular w-28 shrink-0 text-[13px] text-ink-muted" dateTime={e.createdAt}>
        {fmtDateTime(e.createdAt, locale)}
      </time>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className={cx('font-semibold', urgent && 'text-urgent')}>{title}</span>
          <Chip>{e.actor?.name ?? t('events.system')}</Chip>
        </div>
        {detail.length > 0 && <div className="text-[13px] text-ink-muted">{detail.join(' · ')}</div>}
      </div>
    </li>
  );
}

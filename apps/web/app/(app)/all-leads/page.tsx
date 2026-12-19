'use client';
import Link from 'next/link';
import { useState } from 'react';
import { LEAD_KINDS, LEAD_STAGES, LEAD_STATUSES, type LeadKind, type LeadStage, type LeadStatus } from '@nova/shared';
import { api, useApi } from '@/lib/api';
import { fmtAgo, useT } from '@/lib/i18n';
import { ResponseClock } from '@/components/clock';
import { useLeadText } from '@/components/lead-bits';
import { Empty, Input, OutcomeBadge, PageHeader, Panel, Select, Table } from '@/components/ui';

export default function AllLeadsPage() {
  const { t, locale } = useT();
  const txt = useLeadText();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<LeadStatus | ''>('');
  const [stage, setStage] = useState<LeadStage | ''>('');
  const [kind, setKind] = useState<LeadKind | ''>('');
  const [overdue, setOverdue] = useState(false);
  const { data } = useApi(['leads', 'all', q, status, stage, kind, overdue], () =>
    api.leads.list({ view: overdue ? 'overdue' : 'all', q: q || undefined, status: status || undefined, stage: stage || undefined, kind: kind || undefined, limit: 200 }),
  );
  return (
    <>
      <PageHeader title={t('allLeads.title')} subtitle={t('allLeads.subtitle')} />
      <div className="flex flex-wrap items-end gap-3">
        <Input type="search" placeholder={t('common.search')} aria-label={t('common.search')} value={q} onChange={(e) => setQ(e.target.value)} className="w-64" />
        <Select aria-label={t('common.status')} value={status} onChange={(e) => setStatus(e.target.value as LeadStatus)}>
          <option value="">{t('common.status')}: {t('common.all')}</option>
          {LEAD_STATUSES.map((s) => (
            <option key={s} value={s}>
              {t(`actions.${s}`)}
            </option>
          ))}
        </Select>
        <Select aria-label={t('common.stage')} value={stage} onChange={(e) => setStage(e.target.value as LeadStage)}>
          <option value="">{t('common.stage')}: {t('common.all')}</option>
          {LEAD_STAGES.map((s) => (
            <option key={s} value={s}>
              {t(`stages.${s}`)}
            </option>
          ))}
        </Select>
        <Select aria-label={t('intake.kind')} value={kind} onChange={(e) => setKind(e.target.value as LeadKind)}>
          <option value="">{t('intake.kind')}: {t('common.all')}</option>
          {LEAD_KINDS.map((k) => (
            <option key={k} value={k}>
              {k === 'FRESH' ? t('leads.fresh') : t('leads.cold')}
            </option>
          ))}
        </Select>
        <label className="flex h-10 items-center gap-2">
          <input type="checkbox" checked={overdue} onChange={(e) => setOverdue(e.target.checked)} />
          {t('manage.overdueNow')}
        </label>
      </div>
      <Panel className="overflow-hidden">
        {!data ? (
          <Empty>{t('common.loading')}</Empty>
        ) : !data.length ? (
          <Empty>{t('common.noData')}</Empty>
        ) : (
          <Table>
            <thead>
              <tr>
                <th>{t('common.client')}</th>
                <th>{t('common.status')}</th>
                <th>{t('common.holder')}</th>
                <th>{t('common.clock')}</th>
                <th>{t('common.added')}</th>
              </tr>
            </thead>
            <tbody>
              {data.map((l) => (
                <tr key={l.id}>
                  <td>
                    <Link href={`/lead/${l.id}`} className="font-semibold text-action">
                      {l.client.name}
                    </Link>
                    <span className="block text-[13px] text-ink-muted">{txt.want(l)}</span>
                  </td>
                  <td>
                    <OutcomeBadge status={l.status} />
                  </td>
                  <td>
                    {l.holder?.name ?? '—'}
                    <span className="block text-xs text-ink-muted">
                      {t(`stages.${l.stage}`)}
                      {l.team ? ` · ${l.team.name}` : ''}
                    </span>
                  </td>
                  <td>{l.clockDeadline ? <ResponseClock deadline={l.clockDeadline} assignedAt={l.assignedAt} /> : '—'}</td>
                  <td className="text-ink-muted">
                    {txt.source(l)}
                    <span className="block text-xs">{fmtAgo(l.createdAt, locale)}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Panel>
    </>
  );
}

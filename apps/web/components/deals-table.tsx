'use client';
import { useState } from 'react';
import { FINANCE_STATUSES, type DealItem, type FinanceStatus } from '@nova/shared';
import { api, errorMessage } from '@/lib/api';
import { fmtDateTime, fmtNumber, useT } from '@/lib/i18n';
import { Empty, Notice, OutcomeBadge, Select, Table } from './ui';

export function DealsTable({ deals, canSetStatus, showSalesman, onChanged }: { deals: DealItem[] | undefined; canSetStatus?: boolean; showSalesman?: boolean; onChanged?: () => void }) {
  const { t, locale } = useT();
  const [err, setErr] = useState<string | null>(null);
  if (!deals) return <Empty>{t('common.loading')}</Empty>;
  if (!deals.length) return <Empty>{t('common.noData')}</Empty>;

  async function openPage(id: string) {
    try {
      const { url } = await api.attachments.url(id);
      window.open(url, '_blank', 'noopener');
    } catch (e) {
      setErr(errorMessage(e));
    }
  }

  return (
    <>
      {err && <Notice tone="error">{err}</Notice>}
      <Table>
        <thead>
          <tr>
            <th>{t('common.client')}</th>
            <th>{t('common.status')}</th>
            {showSalesman && <th>{t('common.salesman')}</th>}
            <th>{t('leads.unit')}</th>
            <th>{t('leads.dealValue')}</th>
            <th>{t('deals.pages')}</th>
            <th>{t('nav.deals')}</th>
            <th>{t('common.added')}</th>
          </tr>
        </thead>
        <tbody>
          {deals.map((d) => (
            <tr key={d.id}>
              <td className="font-semibold">{d.client.name}</td>
              <td>
                <OutcomeBadge status={d.kind} />
              </td>
              {showSalesman && (
                <td>
                  {d.salesman.name}
                  {d.team && <span className="block text-xs text-ink-muted">{d.team.name}</span>}
                </td>
              )}
              <td>
                {d.unit}
                {d.project && <span className="block text-xs text-ink-muted">{d.project}</span>}
              </td>
              <td className="tabular">{fmtNumber(d.value)}</td>
              <td>
                <div className="flex gap-1">
                  {d.contractPages.map((p) => (
                    <button
                      key={p.id}
                      onClick={() => openPage(p.id)}
                      className="h-8 w-8 rounded border border-line-strong text-xs font-semibold hover:bg-sunken"
                      aria-label={`${t('deals.pages')} ${p.pageNo}`}
                    >
                      {p.pageNo}
                    </button>
                  ))}
                </div>
              </td>
              <td>
                {canSetStatus ? (
                  <Select
                    aria-label={t('deals.setStatus')}
                    value={d.financeStatus}
                    onChange={async (e) => {
                      await api.deals.setStatus(d.id, e.target.value as FinanceStatus);
                      onChanged?.();
                    }}
                  >
                    {FINANCE_STATUSES.map((s) => (
                      <option key={s} value={s}>
                        {t(`finance.${s}`)}
                      </option>
                    ))}
                  </Select>
                ) : (
                  t(`finance.${d.financeStatus}`)
                )}
              </td>
              <td className="text-ink-muted">{fmtDateTime(d.createdAt, locale)}</td>
            </tr>
          ))}
        </tbody>
      </Table>
    </>
  );
}

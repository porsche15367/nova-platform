'use client';
import Link from 'next/link';
import { api, useApi } from '@/lib/api';
import { fmtDateTime, useT } from '@/lib/i18n';
import { useNow } from '@/components/clock';
import { useLeadText } from '@/components/lead-bits';
import { Empty, PageHeader, Panel, Table, cx } from '@/components/ui';

export default function CallbacksPage() {
  const { t, locale } = useT();
  const txt = useLeadText();
  const now = useNow();
  const { data } = useApi(['leads', 'callbacks'], () => api.leads.list({ view: 'callbacks' }));
  return (
    <>
      <PageHeader title={t('callbacks.title')} subtitle={t('callbacks.subtitle')} />
      <Panel className="overflow-hidden">
        {!data ? (
          <Empty>{t('common.loading')}</Empty>
        ) : !data.length ? (
          <Empty>{t('callbacks.empty')}</Empty>
        ) : (
          <Table>
            <thead>
              <tr>
                <th>{t('callbacks.due')}</th>
                <th>{t('common.client')}</th>
                <th>{t('common.request')}</th>
                <th>{t('common.phone')}</th>
              </tr>
            </thead>
            <tbody>
              {data.map((l) => {
                const late = l.callbackAt && new Date(l.callbackAt).getTime() < now;
                return (
                  <tr key={l.id}>
                    <td>
                      <span
                        className={cx(
                          'rounded-[4px] px-2 py-0.5 text-xs font-semibold',
                          late ? 'bg-urgent text-urgent-ink' : 'bg-clock-soft text-clock-ink',
                        )}
                      >
                        {late ? t('callbacks.overdue') + ' · ' : ''}
                        {fmtDateTime(l.callbackAt, locale)}
                      </span>
                    </td>
                    <td className="font-semibold">
                      <Link href="/leads" className="text-ink">
                        {l.client.name}
                      </Link>
                    </td>
                    <td className="text-ink-muted">{txt.want(l)}</td>
                    <td>
                      <a href={`tel:${l.client.phone.replace(/\s/g, '')}`} dir="ltr" className="text-action">
                        {l.client.phone}
                      </a>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        )}
      </Panel>
    </>
  );
}

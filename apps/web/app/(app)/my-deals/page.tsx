'use client';
import { api, useApi } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { DealsTable } from '@/components/deals-table';
import { PageHeader, Panel } from '@/components/ui';

export default function MyDealsPage() {
  const { t } = useT();
  const { data } = useApi(['deals', 'mine'], () => api.deals.list({ mine: true }));
  return (
    <>
      <PageHeader title={t('myDeals.title')} subtitle={t('myDeals.subtitle')} />
      <Panel className="overflow-hidden">
        <DealsTable deals={data} />
      </Panel>
    </>
  );
}

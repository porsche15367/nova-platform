'use client';
import { api, useApi } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { useSession } from '@/lib/session';
import { DealsTable } from '@/components/deals-table';
import { PageHeader, Panel } from '@/components/ui';

export default function DealsPage() {
  const { t } = useT();
  const s = useSession();
  const { data, mutate } = useApi(['deals', 'all'], () => api.deals.list());
  return (
    <>
      <PageHeader title={t('deals.title')} subtitle={t('deals.subtitle')} />
      <Panel className="overflow-hidden">
        <DealsTable deals={data} showSalesman canSetStatus={s.has('FINANCE', 'GM', 'CEO')} onChanged={() => mutate()} />
      </Panel>
    </>
  );
}

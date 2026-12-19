'use client';
import { useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { useT } from '@/lib/i18n';
import { DashboardView } from '@/components/dashboard';

function View() {
  const { t } = useT();
  const id = useSearchParams().get('id') ?? undefined;
  return <DashboardView scope="SALES_UNIT" id={id} title={t('manage.unitTitle')} />;
}

export default function Page() {
  return (
    <Suspense>
      <View />
    </Suspense>
  );
}

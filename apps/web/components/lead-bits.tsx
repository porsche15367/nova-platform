'use client';
import type { LeadSummary } from '@nova/shared';
import { fmtMoney, useT } from '@/lib/i18n';

/** "Apartment, 3 rooms · Facebook campaign" */
export function useLeadText() {
  const { t } = useT();
  return {
    want(l: Pick<LeadSummary, 'propertyType' | 'rooms' | 'project'>) {
      const parts = [l.propertyType ? t(`types.${l.propertyType}`) : t('common.request')];
      if (l.rooms) parts.push(`${l.rooms} ${t('intake.rooms').toLowerCase()}`);
      if (l.project) parts.push(l.project);
      return parts.join(', ');
    },
    budget(l: Pick<LeadSummary, 'budgetMin' | 'budgetMax'>) {
      if (!l.budgetMin && !l.budgetMax) return '—';
      if (l.budgetMin && l.budgetMax) return `${fmtMoney(l.budgetMin)} ${t('common.to')} ${fmtMoney(l.budgetMax)}`;
      return fmtMoney(l.budgetMin ?? l.budgetMax);
    },
    source: (l: Pick<LeadSummary, 'source'>) => t(`sources.${l.source}`),
  };
}

'use client';
import type { NotificationItem } from '@nova/shared';
import { useT } from './i18n';

/** Words an alert in the reader's language from its data. Falls back to the stored English text. */
export function useNotificationText() {
  const { t, raw } = useT();
  return (n: NotificationItem): { title: string; body: string } => {
    const pair = raw<string[]>(`alerts.text.${n.type}`);
    const d = n.data as Record<string, string | number | null | undefined>;
    if (!pair || !d.client) return { title: n.title, body: n.body };
    const vars: Record<string, string | number> = {
      client: String(d.client),
      request: d.propertyType ? t(`types.${d.propertyType}`) : t('common.request'),
      n: Number(d.minutes ?? 15),
      holder: String(d.holder ?? ''),
      team: d.team ? `, ${d.team}` : '',
      sm: d.salesManager ? t('alerts.under', { name: String(d.salesManager) }) : '',
      to: String(d.toName ?? ''),
      kind: d.kind ? t(`actions.${d.kind}`) : '',
      by: String(d.by ?? ''),
    };
    const fill = (s: string) => s.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? ''));
    return { title: fill(pair[0]), body: fill(pair[1]) };
  };
}

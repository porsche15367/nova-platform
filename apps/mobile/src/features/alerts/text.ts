import type { NotificationItem } from '@nova/shared';
import type { I18n } from '@/lib/i18n';
import type { IconName } from '@/ui/icon';

/** The alert's words in the reader's language, the same as the web's notificationText. */
export function alertText(
  i: I18n,
  n: NotificationItem,
  meId?: string | null,
): { title: string; body: string } {
  const d = n.data as Record<string, string | number | null | undefined>;
  const mine = !!meId && d.holderUserId === meId && n.type === 'CLOCK_EXPIRED';
  const pair = i.raw<string[]>(mine ? 'alerts.text.CLOCK_EXPIRED_MINE' : `alerts.text.${n.type}`);
  if (!pair || !d.client) return { title: n.title, body: n.body };
  const vars: Record<string, string | number> = {
    client: String(d.client),
    request: d.propertyType ? i.t(`types.${d.propertyType}`) : i.t('common.request'),
    n: Number(d.minutes ?? 15),
    holder: String(d.holder ?? ''),
    team: d.team ? `, ${d.team}` : '',
    sm: d.salesManager ? i.t('alerts.under', { name: String(d.salesManager) }) : '',
    to: String(d.toName ?? ''),
    kind: d.kind ? i.t(`actions.${d.kind}`) : '',
    by: String(d.by ?? ''),
    code: String(d.code ?? ''),
    reason: String(d.reason ?? '').replace(/[.。!?؟]+$/u, ''),
  };
  const fill = (s: string) => s.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? ''));
  // An alert saved without the person's name reads "Unit A-12 released", never "released by" with nothing after it.
  const title =
    !vars.by && pair[0]!.includes('{by}')
      ? (i.raw<string>(`alerts.textNoBy.${n.type}`) ?? pair[0]!)
      : pair[0]!;
  return { title: fill(title), body: fill(pair[1]!) };
}

export type Tint = 'urgent' | 'action' | 'clock' | 'positive' | 'muted';
const LOOK: Partial<Record<NotificationItem['type'], { icon: IconName; tint: Tint }>> = {
  CLOCK_EXPIRED: { icon: 'clock', tint: 'urgent' },
  AUTO_SWITCH_FAILED: { icon: 'users', tint: 'urgent' },
  LEAD_ASSIGNED: { icon: 'inbox', tint: 'action' },
  CALLBACK_DUE: { icon: 'calendar', tint: 'clock' },
  CALLBACK_MISSED: { icon: 'calendar', tint: 'clock' },
  DEAL_CREATED: { icon: 'wallet', tint: 'positive' },
  LEAD_MOVED: { icon: 'users', tint: 'muted' },
  AUTO_SWITCHED: { icon: 'users', tint: 'muted' },
  UNIT_RELEASED: { icon: 'home', tint: 'muted' },
};
export const alertLook = (n: NotificationItem) =>
  LOOK[n.type] ?? { icon: 'bell' as IconName, tint: 'muted' as Tint };

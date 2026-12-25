import type { Me, NotificationItem } from '@nova/shared';
import type { Href } from 'expo-router';
import { collectsFirst } from '@/lib/me';
import { queryClient } from '@/lib/query';

/** Where an alert leads: the accountant's reminders open the deal or To collect, the rest open their lead. */
export function alertHref(n: {
  type?: NotificationItem['type'];
  leadId?: string | null;
  dealId?: string | null;
}): Href | null {
  if (n.type === 'COLLECT_DUE' && n.dealId) return { pathname: '/to-collect/[id]', params: { id: n.dealId } };
  if (n.type === 'COLLECT_DUE' || n.type === 'COLLECT_MANY') return '/to-collect';
  // An accountant with no sales role can't read leads: the alert itself says it all.
  if (collectsFirst(queryClient.getQueryData<Me>(['me']))) return null;
  return n.leadId ? { pathname: '/lead/[id]', params: { id: n.leadId } } : null;
}

/** The same, for an alert as the server lists it. */
export const notificationHref = (n: Pick<NotificationItem, 'type' | 'leadId' | 'data'>) =>
  alertHref({ type: n.type, leadId: n.leadId, dealId: n.data?.['dealId'] as string | undefined });

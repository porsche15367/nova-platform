import type { Me, NotificationItem } from '@nova/shared';
import type { Href } from 'expo-router';
import { answersLeave, collectsFirst } from '@/lib/me';
import { queryClient } from '@/lib/query';

/** Sent to whoever holds the interview. */
const INTERVIEWS: string[] = ['INTERVIEW_SET', 'INTERVIEW_OFF', 'INTERVIEW_SOON', 'INTERVIEW_ANSWER'];

function workHref(type: string): Href {
  if (/^(CHECK_|FIX_|ATTENDANCE_)/.test(type)) return '/work/attendance';
  if (/^LEAVE_/.test(type)) return '/work/time-off';
  if (/^(SALARY_|ADVANCE_|COMMISSION_)/.test(type)) return '/work/pay';
  if (/^(LETTER_|PROPERTY_)/.test(type)) return '/work/letters';
  if (/^FRIEND_/.test(type)) return '/work/jobs';
  if (/^(RESIGNATION_|LEAVING_)/.test(type)) return '/work/file';
  return '/work';
}

/** Where an alert leads: the accountant's reminders open the deal or To collect, the rest open their lead. */
export function alertHref(n: {
  type?: NotificationItem['type'];
  leadId?: string | null;
  dealId?: string | null;
  /** News about the reader's own job, which opens the page of My work it is about. */
  myWork?: boolean | null;
  /** A request for time off that someone else sent. */
  leave?: boolean | null;
}): Href | null {
  if (n.myWork) return workHref(n.type ?? '');
  if (n.type && INTERVIEWS.includes(n.type)) return '/work/jobs';
  if (n.leave) return answersLeave(queryClient.getQueryData<Me>(['me'])) ? '/work/requests' : null;
  if (n.type === 'COLLECT_DUE' && n.dealId) return { pathname: '/to-collect/[id]', params: { id: n.dealId } };
  if (n.type === 'COLLECT_DUE' || n.type === 'COLLECT_MANY') return '/to-collect';
  // An accountant with no sales role can't read leads: the alert itself says it all.
  if (collectsFirst(queryClient.getQueryData<Me>(['me']))) return null;
  return n.leadId ? { pathname: '/lead/[id]', params: { id: n.leadId } } : null;
}

/** The same, for an alert as the server lists it. */
export const notificationHref = (n: Pick<NotificationItem, 'type' | 'leadId' | 'data'>) =>
  alertHref({
    type: n.type,
    leadId: n.leadId,
    dealId: n.data?.['dealId'] as string | undefined,
    myWork: !!n.data?.['myWork'],
    leave: !!n.data?.['leave'],
  });

import type { NotificationItem } from '@nova/shared';
import type { IconName } from '@/ui/icon';

/** The alert's words in the reader's language, shared with the server's push texts. */
export { alertText } from '@nova/shared';

export type Tint = 'urgent' | 'action' | 'clock' | 'positive' | 'muted';
const LOOK: Partial<Record<NotificationItem['type'], { icon: IconName; tint: Tint }>> = {
  CLOCK_EXPIRED: { icon: 'clock', tint: 'urgent' },
  AUTO_SWITCH_FAILED: { icon: 'users', tint: 'urgent' },
  LEAD_ASSIGNED: { icon: 'inbox', tint: 'action' },
  CALLBACK_DUE: { icon: 'calendar', tint: 'clock' },
  CALLBACK_MISSED: { icon: 'calendar', tint: 'clock' },
  MEETING_DUE: { icon: 'calendar', tint: 'clock' },
  MEETING_MISSED: { icon: 'calendar', tint: 'clock' },
  NOT_REACHABLE_LIMIT: { icon: 'phone', tint: 'muted' },
  LEADS_HANDED_MANY: { icon: 'users', tint: 'action' },
  DEAL_CREATED: { icon: 'wallet', tint: 'positive' },
  LEAD_MOVED: { icon: 'users', tint: 'muted' },
  AUTO_SWITCHED: { icon: 'users', tint: 'muted' },
  PLAN_NEEDED: { icon: 'calendar', tint: 'clock' },
  PLAN_RETURNED: { icon: 'calendar', tint: 'urgent' },
  PLAN_READY: { icon: 'calendar', tint: 'action' },
  COLLECT_DUE: { icon: 'calendar', tint: 'clock' },
  COLLECT_MANY: { icon: 'calendar', tint: 'clock' },
  CHEQUE_IN_DUE: { icon: 'wallet', tint: 'clock' },
  CHEQUE_OUT_DUE: { icon: 'wallet', tint: 'clock' },
  REGULAR_DUE: { icon: 'wallet', tint: 'clock' },
  SALARY_ASKED: { icon: 'wallet', tint: 'clock' },
  SALARY_APPROVED: { icon: 'wallet', tint: 'positive' },
  SALARY_REJECTED: { icon: 'wallet', tint: 'urgent' },
  CONTRACT_ENDING: { icon: 'calendar', tint: 'clock' },
  TRIAL_ENDING: { icon: 'calendar', tint: 'clock' },
  PAPER_ENDING: { icon: 'calendar', tint: 'clock' },
  CHECK_IN_REMINDER: { icon: 'clock', tint: 'clock' },
  CHECK_OUT_REMINDER: { icon: 'clock', tint: 'clock' },
  FIX_ASKED: { icon: 'clock', tint: 'clock' },
  FIX_APPROVED: { icon: 'calendar', tint: 'positive' },
  FIX_REJECTED: { icon: 'calendar', tint: 'urgent' },
  ATTENDANCE_CHANGED: { icon: 'clock', tint: 'clock' },
  RATE_TO_APPROVE: { icon: 'wallet', tint: 'clock' },
  RATE_APPROVED: { icon: 'wallet', tint: 'positive' },
  RATE_REJECTED: { icon: 'wallet', tint: 'urgent' },
  COMMISSION_DUE: { icon: 'wallet', tint: 'clock' },
  COMMISSION_READY: { icon: 'wallet', tint: 'clock' },
  COMMISSION_MANY: { icon: 'wallet', tint: 'clock' },
  STAFF_CASH_DUE: { icon: 'wallet', tint: 'clock' },
  CHEQUE_MANY: { icon: 'wallet', tint: 'clock' },
  MONTH_SUMMARY: { icon: 'wallet', tint: 'action' },
  BANK_CHECK: { icon: 'wallet', tint: 'clock' },
  CLIENT_LATE: { icon: 'wallet', tint: 'clock' },
  UNIT_RELEASED: { icon: 'home', tint: 'muted' },
  RESERVATION_ENDING: { icon: 'calendar', tint: 'clock' },
  RESERVATION_ENDED: { icon: 'calendar', tint: 'urgent' },
};
export const alertLook = (n: NotificationItem) =>
  LOOK[n.type] ?? { icon: 'bell' as IconName, tint: 'muted' as Tint };

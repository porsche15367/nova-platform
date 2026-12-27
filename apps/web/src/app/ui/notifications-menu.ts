import { ChangeDetectionStrategy, Component, computed, effect, ElementRef, inject, signal, untracked, viewChild } from '@angular/core';
import { Router, type UrlTree } from '@angular/router';
import { CdkTrapFocus } from '@angular/cdk/a11y';
import type { NotificationItem } from '@nova/shared';
import { I18n } from '../core/i18n';
import { notificationText } from '../core/live';
import { NotificationsStore } from '../core/notifications';
import { Session } from '../core/session';
import { Icon, type IconName } from './icons';
import { BidiText } from './ltr';
import { LeadMoveAccess, MoveLeadDialog, movable } from './move-lead-dialog';

type Look = { icon: IconName; tint: string };
const LOOK: Record<NotificationItem['type'], Look> = {
  CLOCK_EXPIRED: { icon: 'clock', tint: 'bg-urgent-soft text-urgent' },
  AUTO_SWITCH_FAILED: { icon: 'users', tint: 'bg-urgent-soft text-urgent' },
  LEAD_ASSIGNED: { icon: 'inbox', tint: 'bg-action-soft text-action' },
  CALLBACK_DUE: { icon: 'calendar', tint: 'bg-clock-soft text-clock' },
  CALLBACK_MISSED: { icon: 'calendar', tint: 'bg-clock-soft text-clock' },
  MEETING_DUE: { icon: 'handshake', tint: 'bg-clock-soft text-clock' },
  MEETING_MISSED: { icon: 'handshake', tint: 'bg-clock-soft text-clock' },
  NOT_REACHABLE_LIMIT: { icon: 'phone', tint: 'bg-sunken text-ink-muted' },
  LEADS_HANDED_MANY: { icon: 'users', tint: 'bg-action-soft text-action' },
  DEAL_CREATED: { icon: 'wallet', tint: 'bg-positive-soft text-positive' },
  LEAD_MOVED: { icon: 'users', tint: 'bg-sunken text-ink-muted' },
  AUTO_SWITCHED: { icon: 'users', tint: 'bg-sunken text-ink-muted' },
  UNIT_RELEASED: { icon: 'building-search', tint: 'bg-sunken text-ink-muted' },
  RESERVATION_ENDING: { icon: 'clock', tint: 'bg-clock-soft text-clock-ink' },
  RESERVATION_ENDED: { icon: 'clock', tint: 'bg-urgent-soft text-urgent' },
  COLLECT_DUE: { icon: 'calendar', tint: 'bg-clock-soft text-clock-ink' },
  COLLECT_MANY: { icon: 'calendar', tint: 'bg-clock-soft text-clock-ink' },
  CHEQUE_IN_DUE: { icon: 'wallet', tint: 'bg-clock-soft text-clock-ink' },
  CHEQUE_OUT_DUE: { icon: 'wallet', tint: 'bg-clock-soft text-clock-ink' },
  REGULAR_DUE: { icon: 'wallet', tint: 'bg-clock-soft text-clock-ink' },
  SALARY_ASKED: { icon: 'wallet', tint: 'bg-clock-soft text-clock-ink' },
  SALARY_APPROVED: { icon: 'check', tint: 'bg-positive-soft text-positive' },
  SALARY_REJECTED: { icon: 'x', tint: 'bg-urgent-soft text-urgent' },
  CONTRACT_ENDING: { icon: 'id-card', tint: 'bg-clock-soft text-clock-ink' },
  TRIAL_ENDING: { icon: 'id-card', tint: 'bg-clock-soft text-clock-ink' },
  PAPER_ENDING: { icon: 'id-card', tint: 'bg-clock-soft text-clock-ink' },
  CHECK_IN_REMINDER: { icon: 'clock', tint: 'bg-clock-soft text-clock-ink' },
  CHECK_OUT_REMINDER: { icon: 'clock', tint: 'bg-clock-soft text-clock-ink' },
  FIX_ASKED: { icon: 'clock', tint: 'bg-clock-soft text-clock-ink' },
  FIX_APPROVED: { icon: 'check', tint: 'bg-positive-soft text-positive' },
  FIX_REJECTED: { icon: 'x', tint: 'bg-urgent-soft text-urgent' },
  ATTENDANCE_CHANGED: { icon: 'clock', tint: 'bg-clock-soft text-clock-ink' },
  COMMISSION_APPROVED: { icon: 'check', tint: 'bg-positive-soft text-positive' },
  SHARE_TO_APPROVE: { icon: 'wallet', tint: 'bg-clock-soft text-clock-ink' },
  PAYROLL_DUE: { icon: 'wallet', tint: 'bg-clock-soft text-clock-ink' },
  PAYROLL_TO_APPROVE: { icon: 'wallet', tint: 'bg-clock-soft text-clock-ink' },
  PAYROLL_APPROVED: { icon: 'check', tint: 'bg-positive-soft text-positive' },
  PAYROLL_REJECTED: { icon: 'x', tint: 'bg-urgent-soft text-urgent' },
  SALARY_PAID: { icon: 'wallet', tint: 'bg-positive-soft text-positive' },
  ADVANCE_ASKED: { icon: 'wallet', tint: 'bg-clock-soft text-clock-ink' },
  ADVANCE_AGREED: { icon: 'check', tint: 'bg-positive-soft text-positive' },
  ADVANCE_REJECTED: { icon: 'x', tint: 'bg-urgent-soft text-urgent' },
  ADVANCE_TO_PAY: { icon: 'wallet', tint: 'bg-clock-soft text-clock-ink' },
  HIRE_ASKED: { icon: 'users', tint: 'bg-clock-soft text-clock-ink' },
  HIRE_APPROVED: { icon: 'check', tint: 'bg-positive-soft text-positive' },
  HIRE_REFUSED: { icon: 'x', tint: 'bg-urgent-soft text-urgent' },
  CANDIDATE_SENT: { icon: 'user', tint: 'bg-clock-soft text-clock-ink' },
  INTERVIEW_SET: { icon: 'calendar', tint: 'bg-clock-soft text-clock-ink' },
  INTERVIEW_OFF: { icon: 'x', tint: 'bg-urgent-soft text-urgent' },
  INTERVIEW_SOON: { icon: 'clock', tint: 'bg-clock-soft text-clock-ink' },
  INTERVIEW_ANSWER: { icon: 'message', tint: 'bg-clock-soft text-clock-ink' },
  INTERVIEW_ANSWERED: { icon: 'message', tint: 'bg-positive-soft text-positive' },
  OFFER_ASKED: { icon: 'wallet', tint: 'bg-clock-soft text-clock-ink' },
  OFFER_APPROVED: { icon: 'check', tint: 'bg-positive-soft text-positive' },
  OFFER_REFUSED: { icon: 'x', tint: 'bg-urgent-soft text-urgent' },
  FRIEND_HIRED: { icon: 'handshake', tint: 'bg-positive-soft text-positive' },
  EMPLOYEE_JOINED: { icon: 'user', tint: 'bg-action-soft text-action' },
  RESIGNED: { icon: 'logout', tint: 'bg-clock-soft text-clock-ink' },
  RESIGNATION_WITHDRAWN: { icon: 'check', tint: 'bg-positive-soft text-positive' },
  RESIGNATION_ACCEPTED: { icon: 'check', tint: 'bg-positive-soft text-positive' },
  RESIGNATION_REFUSED: { icon: 'x', tint: 'bg-urgent-soft text-urgent' },
  STAFF_MOVED: { icon: 'user', tint: 'bg-action-soft text-action' },
  STAFF_OFF: { icon: 'logout', tint: 'bg-urgent-soft text-urgent' },
  LEAVING_SET: { icon: 'logout', tint: 'bg-clock-soft text-clock-ink' },
  LEAVING_DUE: { icon: 'logout', tint: 'bg-clock-soft text-clock-ink' },
  LETTER_ASKED: { icon: 'mail', tint: 'bg-clock-soft text-clock-ink' },
  LETTER_READY: { icon: 'mail', tint: 'bg-positive-soft text-positive' },
  LETTER_REFUSED: { icon: 'x', tint: 'bg-urgent-soft text-urgent' },
  PROPERTY_GIVEN: { icon: 'inbox', tint: 'bg-action-soft text-action' },
  LEAVE_ASKED: { icon: 'calendar', tint: 'bg-clock-soft text-clock-ink' },
  LEAVE_APPROVED: { icon: 'check', tint: 'bg-positive-soft text-positive' },
  LEAVE_REJECTED: { icon: 'x', tint: 'bg-urgent-soft text-urgent' },
  LEAVE_CHANGED: { icon: 'calendar', tint: 'bg-clock-soft text-clock-ink' },
  RATE_TO_APPROVE: { icon: 'wallet', tint: 'bg-clock-soft text-clock-ink' },
  RATE_APPROVED: { icon: 'check', tint: 'bg-positive-soft text-positive' },
  RATE_REJECTED: { icon: 'x', tint: 'bg-urgent-soft text-urgent' },
  COMMISSION_DUE: { icon: 'wallet', tint: 'bg-clock-soft text-clock-ink' },
  COMMISSION_READY: { icon: 'wallet', tint: 'bg-clock-soft text-clock-ink' },
  COMMISSION_MANY: { icon: 'wallet', tint: 'bg-clock-soft text-clock-ink' },
  STAFF_CASH_DUE: { icon: 'wallet', tint: 'bg-clock-soft text-clock-ink' },
  CHEQUE_MANY: { icon: 'wallet', tint: 'bg-clock-soft text-clock-ink' },
  MONTH_SUMMARY: { icon: 'wallet', tint: 'bg-action-soft text-action' },
  BANK_CHECK: { icon: 'wallet', tint: 'bg-clock-soft text-clock-ink' },
  CLIENT_LATE: { icon: 'clock', tint: 'bg-urgent-soft text-urgent' },
  DEAL_CANCELLED: { icon: 'x', tint: 'bg-urgent-soft text-urgent' },
  DEAL_RESTORED: { icon: 'wallet', tint: 'bg-positive-soft text-positive' },
  LEADS_LEFT: { icon: 'users', tint: 'bg-urgent-soft text-urgent' },
  APPROVER_MISSING: { icon: 'wallet', tint: 'bg-urgent-soft text-urgent' },
  MONTH_REOPENED: { icon: 'wallet', tint: 'bg-clock-soft text-clock-ink' },
  LEAVE_COVER: { icon: 'calendar', tint: 'bg-clock-soft text-clock-ink' },
  REQUEST_WAITING: { icon: 'clock', tint: 'bg-clock-soft text-clock-ink' },
  PAYROLL_TAKEN_BACK: { icon: 'wallet', tint: 'bg-clock-soft text-clock-ink' },
  PLAN_NEEDED: { icon: 'calendar', tint: 'bg-clock-soft text-clock-ink' },
  PLAN_RETURNED: { icon: 'calendar', tint: 'bg-urgent-soft text-urgent' },
  PLAN_READY: { icon: 'calendar', tint: 'bg-action-soft text-action' },
  PAYMENT_TO_APPROVE: { icon: 'wallet', tint: 'bg-clock-soft text-clock-ink' },
  PAYMENT_APPROVED: { icon: 'check', tint: 'bg-positive-soft text-positive' },
  PAYMENT_REJECTED: { icon: 'x', tint: 'bg-urgent-soft text-urgent' },
  APPROVAL_HANDED: { icon: 'key', tint: 'bg-action-soft text-action' },
};
export const notificationLook = (n: NotificationItem): Look => LOOK[n.type] ?? { icon: 'bell', tint: 'bg-sunken text-ink-muted' };

/** Where a notification leads: deal news opens Deals (or My deals for a salesman), the rest opens the lead. */
export function notificationLink(s: Session, n: NotificationItem): string[] | UrlTree | null {
  if (n.data['myWork']) return s.modules().has('hr') ? ['/my-work'] : null;
  if (n.data['interview']) return s.modules().has('hr') ? (s.has('CEO') ? ['/hiring'] : ['/my-work']) : null;
  if (n.data['candidateId']) return s.modules().has('hr') && s.has('CEO', 'HR') ? ['/hiring/candidates', String(n.data['candidateId'])] : null;
  if (n.data['hiring']) {
    if (!s.modules().has('hr') || !s.has('CEO', 'HR', 'GM', 'DIRECTOR', 'SALES_MANAGER', 'TEAM_LEADER')) return null;
    return n.data['openingId'] && s.has('CEO', 'HR') ? ['/hiring/jobs', String(n.data['openingId'])] : ['/hiring'];
  }
  if (n.data['moves']) return s.modules().has('hr') && s.has('CEO', 'HR') ? ['/moves'] : null;
  // Whoever turns logins on and off meets the person among the logins; HR lands on the file.
  if (n.type === 'EMPLOYEE_JOINED') return s.has('CEO', 'GM', 'ADMIN') ? ['/admin/org'] : null;
  if ((n.type === 'LEAVING_SET' || n.type === 'LEAVING_DUE') && !(n.data['employeeId'] && s.has('CEO', 'HR'))) return s.has('CEO', 'GM', 'ADMIN') ? ['/admin/people'] : null;
  if (n.data['leave']) return s.modules().has('hr') && s.has('CEO', 'HR', 'GM', 'DIRECTOR', 'SALES_MANAGER', 'TEAM_LEADER') ? ['/leave'] : null;
  if (n.data['attendance']) return s.modules().has('hr') && s.has('CEO', 'HR') ? s.url('/attendance', { day: String(n.data['attendance']) }) : null;
  if (n.data['employeeId']) return s.modules().has('hr') && s.has('CEO', 'HR') ? ['/employees', String(n.data['employeeId'])] : null;
  if (n.type.startsWith('PAYROLL_') || n.type.startsWith('ADVANCE_') || n.data['request'] === 'ADVANCE') {
    if (!s.modules().has('hr') || !s.modules().has('finance') || !s.has('CEO', 'HR', 'FINANCE', 'GM')) return null;
    return n.data['month'] ? ['/payroll', String(n.data['month'])] : ['/payroll'];
  }
  if (n.type === 'SHARE_TO_APPROVE') return s.modules().has('finance') && s.has('CEO', 'GM', 'FINANCE') ? ['/accounting/commissions/pay-team'] : null;
  if (n.type.startsWith('COLLECT_')) {
    if (!s.modules().has('finance') || !s.has('CEO', 'GM', 'FINANCE')) return null;
    return n.data['dealId'] ? ['/to-collect', String(n.data['dealId'])] : ['/to-collect'];
  }
  if (n.type.startsWith('CHEQUE_')) {
    if (!s.modules().has('finance') || !s.has('CEO', 'GM', 'FINANCE')) return null;
    return n.data['chequeId'] ? ['/accounting/cheques', String(n.data['chequeId'])] : ['/accounting/cheques'];
  }
  if (n.type.startsWith('RATE_')) return s.modules().has('finance') && s.has('CEO', 'GM', 'FINANCE') ? ['/accounting/commissions/team'] : null;
  if (n.type.startsWith('COMMISSION_')) {
    if (!s.modules().has('finance') || !s.has('CEO', 'GM', 'FINANCE')) return null;
    return n.data['dealId'] ? ['/accounting/commissions/deals', String(n.data['dealId'])] : ['/accounting/commissions'];
  }
  if (n.type === 'REGULAR_DUE') return s.modules().has('finance') && s.has('CEO', 'GM', 'FINANCE') ? ['/accounting/payments/regular'] : null;
  if (n.type === 'STAFF_CASH_DUE') {
    if (!s.modules().has('finance') || !s.has('CEO', 'GM', 'FINANCE')) return null;
    return ['/accounting/staff-cash', String(n.data['staffCashId'])];
  }
  if (n.type === 'APPROVER_MISSING') return s.modules().has('finance') && s.has('CEO') ? ['/accounting/payments'] : null;
  if (n.type === 'MONTH_REOPENED') return s.modules().has('finance') && s.has('CEO', 'GM', 'FINANCE') ? ['/accounting/months'] : null;
  if (n.type === 'MONTH_SUMMARY' || n.type === 'BANK_CHECK') {
    if (!s.modules().has('finance') || !s.has('CEO', 'GM', 'FINANCE')) return null;
    return ['/accounting', n.type === 'BANK_CHECK' ? 'bank' : 'summary'];
  }
  if (n.type.startsWith('PLAN_')) return s.modules().has('brokerage') && n.data['dealId'] ? ['/payment-plans', String(n.data['dealId'])] : null;
  if (n.type.startsWith('PAYMENT_') || n.type === 'APPROVAL_HANDED') {
    if (!s.modules().has('finance') || !s.has('CEO', 'GM', 'FINANCE')) return null;
    return n.data['paymentId'] ? ['/accounting/payments', String(n.data['paymentId'])] : ['/accounting/payments'];
  }
  if ((n.type === 'DEAL_CREATED' || n.type === 'UNIT_RELEASED') && s.has('CEO', 'GM', 'DIRECTOR', 'SALES_MANAGER', 'TEAM_LEADER', 'FINANCE') && s.modules().has('brokerage'))
    return ['/deals'];
  if ((n.type === 'DEAL_CREATED' || n.type === 'UNIT_RELEASED') && s.has('SALESMAN') && s.modules().has('brokerage')) return ['/my-deals'];
  // Whoever can open the lead lands on the reservation and its Extend; Finance works from the deals list.
  if (n.type.startsWith('RESERVATION_') && s.modules().has('brokerage') && n.leadId) return s.leadLink(n.leadId) ?? (s.has('FINANCE') ? ['/deals'] : null);
  if (n.type === 'LEADS_LEFT' && s.modules().has('brokerage')) return s.has('CEO', 'GM', 'OPERATIONS') ? s.url('/all-leads', { stage: 'OPERATIONS' }) : null;
  if (n.type === 'LEAVE_COVER' && s.modules().has('brokerage')) return s.has('CEO', 'GM', 'DIRECTOR', 'SALES_MANAGER', 'TEAM_LEADER') ? ['/all-leads'] : null;
  if (n.type === 'LEADS_HANDED_MANY' && s.modules().has('brokerage')) return s.has('SALESMAN') ? ['/leads'] : s.has('CEO', 'GM', 'DIRECTOR', 'SALES_MANAGER', 'TEAM_LEADER') ? ['/all-leads'] : null;
  return n.leadId ? s.leadLink(n.leadId) : null;
}

/**
 * The bell and its panel: the latest 8, read and unread together. Opening it clears the red count (seen);
 * opening an item marks it read. A panel under the bell on a laptop, the whole screen under the top bar on a phone.
 */
@Component({
  selector: 'nv-notifications-menu',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BidiText, CdkTrapFocus, Icon],
  host: { class: 'relative inline-flex', '(document:pointerdown)': 'outside($event)', '(document:keydown.escape)': 'escape()' },
  template: `
    <button
      #bell
      type="button"
      aria-haspopup="dialog"
      [attr.aria-expanded]="open()"
      [attr.aria-controls]="open() ? 'nv-notifications' : null"
      [attr.aria-label]="store.unseen() ? i.t('notif.bellNew', { n: store.unseen() }) : i.t('notif.title')"
      class="relative grid h-10 w-10 cursor-pointer place-items-center rounded-lg border border-line-strong bg-surface text-ink hover:bg-sunken aria-expanded:bg-sunken max-lg:h-11 max-lg:w-11 max-lg:border-0 max-lg:bg-transparent"
      (click)="toggle()"
    >
      <nv-icon name="bell" />
      @if (store.badge()) {
        <span aria-hidden="true" dir="ltr" class="absolute -end-1.5 -top-1.5 min-w-5 rounded-full bg-urgent px-1 text-center text-xs leading-5 font-semibold text-urgent-ink max-lg:end-0 max-lg:top-0">{{ store.badge() }}</span>
      }
    </button>

    @if (open()) {
      <div
        id="nv-notifications"
        role="dialog"
        [attr.aria-label]="i.t('notif.title')"
        cdkTrapFocus
        class="nv-menu z-50 flex flex-col overflow-hidden border-line bg-surface shadow-lg sm:absolute sm:end-0 sm:top-full sm:mt-1.5 sm:max-h-[min(620px,calc(100dvh-80px))] sm:w-[392px] sm:rounded-[12px] sm:border max-sm:fixed max-sm:inset-x-0 max-sm:top-14 max-sm:bottom-0 max-sm:border-t"
        (keydown)="keys($event)"
      >
        <div class="flex min-h-14 items-center gap-2 border-b border-line ps-4 pe-2">
          <h2 class="m-0 flex-1 text-base font-semibold">{{ i.t('notif.title') }}</h2>
          @if (store.unread()) {
            <button type="button" class="h-11 cursor-pointer rounded-lg border-0 bg-transparent px-2 text-[13px] font-semibold text-action hover:bg-sunken" (click)="store.markRead('all')">
              {{ i.t('notif.markAll') }}
            </button>
          }
          <button type="button" class="grid h-11 w-11 cursor-pointer place-items-center rounded-lg border-0 bg-transparent text-ink hover:bg-sunken sm:hidden" [attr.aria-label]="i.t('common.close')" (click)="close()">
            <nv-icon name="x" />
          </button>
        </div>
        @if (store.failed()) {
          <p role="alert" class="m-0 border-b border-line bg-urgent-soft px-4 py-2 text-[13px] text-urgent">{{ i.t('notif.failed') }}</p>
        }
        <div #list class="min-h-0 flex-1 overflow-y-auto overscroll-contain">
          @if (items(); as list) {
            @if (!list.length) {
              <div class="flex flex-col items-center gap-2 px-6 py-12 text-center text-ink-muted">
                <span class="grid h-12 w-12 place-items-center rounded-full bg-sunken"><nv-icon name="bell" [size]="22" /></span>
                <span class="font-semibold text-ink">{{ i.t('notif.caughtUp') }}</span>
              </div>
            } @else {
              <ul class="m-0 list-none p-0">
                @for (n of list; track n.id) {
                  @let text = words(n);
                  @let look = lookOf(n);
                  @let act = manager() && movable(n) ? access.action(n.leadStatus) : null;
                  @let canMove = !!act;
                  <li class="border-b border-line last:border-b-0" [class]="n.readAt ? '' : 'bg-action-soft/45'">
                    <button
                      type="button"
                      data-row
                      class="flex w-full cursor-pointer items-start gap-3 border-0 bg-transparent px-4 py-3 text-start text-ink hover:bg-sunken focus-visible:bg-sunken"
                      [class.pb-1]="canMove"
                      [attr.aria-label]="(n.readAt ? '' : i.t('notif.unread') + ', ') + text.title + '. ' + text.body + '. ' + i.ago(n.createdAt)"
                      (click)="pick(n)"
                    >
                      <span aria-hidden="true" class="mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-full" [class]="look.tint"><nv-icon [name]="look.icon" [size]="18" /></span>
                      <span class="min-w-0 flex-1" aria-hidden="true">
                        <span class="block text-sm font-semibold" [class.text-urgent]="n.type === 'CLOCK_EXPIRED'">
                          <nv-bidi [text]="text.title" />
                        </span>
                        <span class="line-clamp-2 text-[13px] text-ink-muted">
                          <nv-bidi [text]="text.body" />
                        </span>
                        <span class="block text-xs text-ink-muted">{{ i.ago(n.createdAt) }}</span>
                      </span>
                      @if (!n.readAt) {
                        <span aria-hidden="true" class="mt-2 h-2.5 w-2.5 shrink-0 rounded-full bg-action"></span>
                      }
                    </button>
                    @if (canMove) {
                      <div class="ps-16 pe-4 pb-3">
                        @let verb = act === 'recycle' ? i.t('common.recycle') : i.t('common.moveLead');
                        <button type="button" class="btn btn-move h-9 px-3 text-[13px]" [attr.aria-label]="verb + ': ' + text.title" (click)="move(n, act!)">{{ verb }}</button>
                      </div>
                    }
                  </li>
                }
              </ul>
            }
          } @else {
            <ul class="m-0 list-none p-0" [attr.aria-label]="i.t('common.loading')">
              @for (x of [1, 2, 3]; track x) {
                <li class="flex items-start gap-3 border-b border-line px-4 py-3 last:border-b-0">
                  <span class="h-9 w-9 shrink-0 animate-pulse rounded-full bg-sunken"></span>
                  <span class="flex flex-1 flex-col gap-2 pt-1">
                    <span class="h-3 w-3/5 animate-pulse rounded bg-sunken"></span>
                    <span class="h-3 w-full animate-pulse rounded bg-sunken"></span>
                  </span>
                </li>
              }
            </ul>
          }
        </div>
        <div class="border-t border-line p-2">
          <button type="button" class="h-11 w-full cursor-pointer rounded-lg border-0 bg-transparent text-sm font-semibold text-action hover:bg-sunken" (click)="seeAll()">
            {{ i.t('notif.seeAll') }}
          </button>
        </div>
        <div class="sr-only" aria-live="polite">{{ announce() }}</div>
      </div>
    }
  `,
})
export class NotificationsMenu {
  protected readonly i = inject(I18n);
  protected readonly store = inject(NotificationsStore);
  private readonly s = inject(Session);
  private readonly router = inject(Router);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly bell = viewChild.required<ElementRef<HTMLButtonElement>>('bell');
  private readonly list = viewChild<ElementRef<HTMLElement>>('list');
  private readonly mover = inject(MoveLeadDialog);
  protected readonly movable = movable;
  protected readonly access = inject(LeadMoveAccess);
  protected readonly manager = computed(() => this.s.has('CEO', 'GM', 'DIRECTOR', 'SALES_MANAGER', 'TEAM_LEADER'));
  protected readonly open = signal(false);
  protected readonly items = computed(() => this.store.latest());
  protected readonly announce = signal('');
  protected words = (n: NotificationItem) => notificationText(this.i, n, this.s.me()?.id);
  protected lookOf = notificationLook;
  /** Only Arabic needs the left-to-right islands. */

  constructor() {
    // A new one while the panel is open: say so, keep it seen, and keep the list still under the pointer.
    effect(() => {
      const n = this.store.arrivals();
      if (!n || !untracked(this.open)) return;
      const first = untracked(this.store.latest)?.[0];
      if (first) this.announce.set(this.i.t('notif.arrived', { title: this.words(first).title }));
      const el = this.list()?.nativeElement;
      if (el && el.scrollTop > 0) requestAnimationFrame(() => (el.scrollTop += el.querySelector('li')?.offsetHeight ?? 0));
      void this.store.markSeen();
    });
  }

  protected async toggle() {
    if (this.open()) return this.close();
    this.open.set(true);
    requestAnimationFrame(() => this.rows()[0]?.focus());
    await this.store.markSeen();
    await this.store.load(8);
  }

  close(refocus = true) {
    if (!this.open()) return;
    this.open.set(false);
    this.announce.set('');
    if (refocus) this.bell().nativeElement.focus();
  }

  protected outside(e: PointerEvent) {
    if (this.open() && !this.host.nativeElement.contains(e.target as Node)) this.close(false);
  }
  protected escape() {
    this.close();
  }

  protected pick(n: NotificationItem) {
    if (!n.readAt) void this.store.markRead([n.id]);
    const link = notificationLink(this.s, n);
    if (!link) return;
    this.close(false);
    void this.router.navigateByUrl(Array.isArray(link) ? this.router.createUrlTree(link) : link);
  }

  /** Move straight from the bell: the panel closes, the popup opens, and the alert turns read. */
  protected move(n: NotificationItem, mode: 'move' | 'recycle' = 'move') {
    if (!n.readAt) void this.store.markRead([n.id]);
    this.close(false);
    // The row is gone with the panel, so focus comes back to the bell.
    void this.mover.open(n.leadId!, mode).then(() => this.bell().nativeElement.focus());
  }

  protected seeAll() {
    this.close(false);
    void this.router.navigateByUrl('/notifications');
  }

  private rows() {
    return [...(this.host.nativeElement.querySelectorAll<HTMLButtonElement>('[data-row]') ?? [])];
  }
  protected keys(e: KeyboardEvent) {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'Home' && e.key !== 'End') return;
    const rows = this.rows();
    if (!rows.length) return;
    e.preventDefault();
    const at = rows.indexOf(document.activeElement as HTMLButtonElement);
    const next =
      e.key === 'Home' ? 0 : e.key === 'End' ? rows.length - 1 : e.key === 'ArrowDown' ? Math.min(rows.length - 1, at + 1) : Math.max(0, at < 0 ? 0 : at - 1);
    rows[next]?.focus();
  }
}

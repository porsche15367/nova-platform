import { ChangeDetectionStrategy, Component, computed, inject, OnInit, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { NotificationItem } from '@nova/shared';
import { api, pagedQuery } from '../core/api';
import { LoadMore } from '../ui/paging';
import { I18n } from '../core/i18n';
import { notificationText } from '../core/live';
import { NotificationsStore } from '../core/notifications';
import { Icon } from '../ui/icons';
import { BidiText } from '../ui/ltr';
import { notificationLink, notificationLook } from '../ui/notifications-menu';
import { Session } from '../core/session';
import { LeadMoveAccess, MoveLeadDialog, movable } from '../ui/move-lead-dialog';
import { Empty, PageHeader } from '../ui/ui';

const FILTERS = ['ALL', 'CLOCK_EXPIRED', 'AUTO_SWITCHED', 'LEAD_ASSIGNED', 'CALLBACK_DUE', 'MEETING_DUE', 'DEAL_CREATED'] as const;

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, BidiText, Empty, Icon, LoadMore, PageHeader],
  host: { class: 'contents' },
  template: `
    <nv-page-header [title]="i.t('alerts.title')" [subtitle]="i.t('alerts.subtitle')">
      @if (store.unread()) {
        <button type="button" class="btn btn-secondary" (click)="markAll()">{{ i.t('alerts.markAll') }}</button>
      }
    </nv-page-header>
    @if (store.failed()) {
      <p role="alert" class="m-0 rounded-lg bg-urgent-soft px-4 py-2 text-[13px] text-urgent">{{ i.t('notif.failed') }}</p>
    }
    <div class="flex flex-wrap items-center gap-2">
    <div role="tablist" class="flex flex-wrap gap-2">
      @for (f of filters; track f) {
        <button
          type="button"
          role="tab"
          [attr.aria-selected]="filter() === f"
          (click)="filter.set(f)"
          class="h-9 cursor-pointer rounded-full border px-3 text-[13px] font-semibold"
          [class]="filter() === f ? 'border-action bg-action text-action-ink' : 'border-line-strong bg-surface text-ink'"
        >
          {{ f === 'ALL' ? i.t('common.all') : i.t('alerts.types.' + f) }}
        </button>
      }
    </div>
      <label class="ms-auto flex min-h-11 cursor-pointer items-center gap-2 text-sm font-semibold">
        <input type="checkbox" class="h-4 w-4 accent-[var(--action)]" [checked]="unreadOnly()" (change)="unreadOnly.set(!unreadOnly())" />
        {{ i.t('alerts.unreadOnly') }}
      </label>
    </div>
    <section class="panel overflow-hidden">
      @if (!q.data()) {
        <nv-empty>{{ i.t('common.loading') }}</nv-empty>
      } @else if (!items().length) {
        <nv-empty>{{ unreadOnly() ? i.t('alerts.noUnread') : i.t('alerts.empty') }}</nv-empty>
      } @else {
        <ul class="m-0 list-none p-0">
          @for (n of items(); track n.id) {
            @let text = words(n);
            @let look = lookOf(n);
            <li class="border-b border-line last:border-b-0" [class]="!n.readAt ? 'bg-action-soft/45' : ''">
              <div class="flex flex-wrap items-start gap-3 px-5 py-3">
                <span aria-hidden="true" class="grid h-9 w-9 shrink-0 place-items-center rounded-full" [class]="look.tint"><nv-icon [name]="look.icon" [size]="18" /></span>
                <div class="min-w-0 flex-1">
                  @if (!n.readAt) { <span class="sr-only">{{ i.t('notif.unread') }}, </span> }
                  <div class="font-semibold" [class.text-urgent]="n.type === 'CLOCK_EXPIRED'">
                    <nv-bidi [text]="text.title" />
                  </div>
                  <div class="text-[13px] text-ink-muted">
                    <nv-bidi [text]="text.body" />
                  </div>
                  <div class="text-xs text-ink-muted">{{ i.t('alerts.types.' + n.type) }} · {{ i.ago(n.createdAt) }}</div>
                </div>
                @if (n.leadId && s.leadLink(n.leadId); as link) {
                  <div class="flex items-center gap-2">
                    <a [routerLink]="link" (click)="markRead(n)" class="text-[13px] font-semibold text-action">
                      {{ canMove() ? i.t('common.seeHistory') : i.t('common.open') }}
                    </a>
                    @if (canMove() && movable(n) && access.action(n.leadStatus); as act) {
                      <button type="button" class="btn btn-move" (click)="toggle(n, act)">{{ act === 'recycle' ? i.t('common.recycle') : i.t('common.moveLead') }}</button>
                    }
                  </div>
                }
                @if (!n.leadId && linkOf(s, n); as link) {
                  <a [routerLink]="link" (click)="markRead(n)" class="text-[13px] font-semibold text-action">{{ i.t('common.open') }}</a>
                }
                @if (!n.readAt) {
                  <span aria-hidden="true" class="mt-2 h-2.5 w-2.5 shrink-0 rounded-full bg-action"></span>
                }
              </div>
            </li>
          }
        </ul>
        <nv-load-more class="border-t border-line" [shown]="items().length" [hasMore]="q.hasMore()" [loading]="q.loadingMore()" (more)="q.loadMore()" />
      }
    </section>
  `,
})
export class AlertsPage implements OnInit {
  protected readonly i = inject(I18n);
  protected readonly s = inject(Session);
  protected readonly filters = FILTERS;
  protected readonly filter = signal<(typeof FILTERS)[number]>('ALL');
  private readonly mover = inject(MoveLeadDialog);
  protected readonly movable = movable;
  protected readonly access = inject(LeadMoveAccess);
  protected readonly store = inject(NotificationsStore);
  protected readonly unreadOnly = signal(false);
  /** The type chips and "unread only" filter on the server, so every page matches them. */
  protected readonly q = pagedQuery(
    () => ['notifications', 'list', this.unreadOnly(), this.filter()],
    (_k, cursor) =>
      api.notifications.list({ unread: this.unreadOnly() || undefined, type: this.filter() === 'ALL' ? undefined : this.filter(), cursor }),
  );
  protected readonly items = computed(() => this.q.data() ?? []);
  protected lookOf = notificationLook;
  protected linkOf = notificationLink;

  /** Opening the page counts as seeing, like opening the bell. */
  ngOnInit() {
    void this.store.markSeen();
  }
  protected readonly canMove = computed(() => this.s.has('CEO', 'GM', 'DIRECTOR', 'SALES_MANAGER', 'TEAM_LEADER'));
  protected words = (n: NotificationItem) => notificationText(this.i, n, this.s.me()?.id);

  async markRead(n: NotificationItem) {
    if (!n.readAt) {
      await this.store.markRead([n.id]);
      await this.q.reload();
    }
  }
  async markAll() {
    await this.store.markRead('all');
    await this.q.reload();
  }
  /** Move straight from the alert; it turns read, and the page stays. */
  toggle(n: NotificationItem, mode: 'move' | 'recycle' = 'move') {
    if (!n.leadId) return;
    void this.markRead(n);
    void this.mover.open(n.leadId, mode);
  }
}

import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { NotificationItem } from '@nova/shared';
import { api, query } from '../core/api';
import { I18n } from '../core/i18n';
import { notificationText } from '../core/live';
import { Session } from '../core/session';
import { MoveLead } from '../ui/move-lead';
import { Empty, PageHeader } from '../ui/ui';

const FILTERS = ['ALL', 'CLOCK_EXPIRED', 'AUTO_SWITCHED', 'LEAD_ASSIGNED', 'CALLBACK_DUE', 'DEAL_CREATED'] as const;

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, Empty, MoveLead, PageHeader],
  host: { class: 'contents' },
  template: `
    <nv-page-header [title]="i.t('alerts.title')" [subtitle]="i.t('alerts.subtitle')">
      <button type="button" class="btn btn-secondary" (click)="markAll()">{{ i.t('alerts.markAll') }}</button>
    </nv-page-header>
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
    <section class="panel overflow-hidden">
      @if (!q.data()) {
        <nv-empty>{{ i.t('common.loading') }}</nv-empty>
      } @else if (!items().length) {
        <nv-empty>{{ i.t('alerts.empty') }}</nv-empty>
      } @else {
        <ul class="m-0 list-none p-0">
          @for (n of items(); track n.id) {
            @let text = words(n);
            <li class="border-b border-line last:border-b-0" [class]="!n.readAt ? 'bg-action-soft/40' : ''">
              <div class="flex flex-wrap items-start gap-3 px-5 py-3">
                <span aria-hidden="true" class="mt-2 h-2 w-2 shrink-0 rounded-full" [class]="n.type === 'CLOCK_EXPIRED' ? 'bg-urgent' : n.readAt ? 'bg-transparent' : 'bg-action'"></span>
                <div class="min-w-0 flex-1">
                  <div class="font-semibold" [class.text-urgent]="n.type === 'CLOCK_EXPIRED'">{{ text.title }}</div>
                  <div class="text-[13px] text-ink-muted">{{ text.body }}</div>
                  <div class="text-xs text-ink-muted">{{ i.t('alerts.types.' + n.type) }} · {{ i.ago(n.createdAt) }}</div>
                </div>
                @if (n.leadId) {
                  <div class="flex items-center gap-2">
                    <a [routerLink]="canMove() ? ['/lead', n.leadId] : ['/leads']" (click)="markRead(n)" class="text-[13px] font-semibold text-action">
                      {{ canMove() ? i.t('common.seeHistory') : i.t('common.open') }}
                    </a>
                    @if (canMove() && n.type === 'CLOCK_EXPIRED') {
                      <button type="button" class="btn btn-move" (click)="toggle(n)">{{ i.t('common.moveLead') }}</button>
                    }
                  </div>
                }
              </div>
              @if (open() === n.id && n.leadId) {
                <div class="border-t border-line bg-surface px-5 py-4">
                  <nv-move-lead [leadId]="n.leadId" mode="move" (done)="open.set(null)" />
                </div>
              }
            </li>
          }
        </ul>
      }
    </section>
  `,
})
export class AlertsPage {
  protected readonly i = inject(I18n);
  private readonly s = inject(Session);
  protected readonly filters = FILTERS;
  protected readonly filter = signal<(typeof FILTERS)[number]>('ALL');
  protected readonly open = signal<string | null>(null);
  protected readonly q = query(() => ['notifications', 'list'], () => api.notifications.list({ limit: 100 }));
  protected readonly items = computed(() => (this.q.data()?.items ?? []).filter((n) => this.filter() === 'ALL' || n.type === this.filter()));
  protected readonly canMove = computed(() => this.s.has('CEO', 'GM', 'DIRECTOR', 'SALES_MANAGER', 'TEAM_LEADER'));
  protected words = (n: NotificationItem) => notificationText(this.i, n);

  async markRead(n: NotificationItem) {
    if (!n.readAt) {
      await api.notifications.read([n.id]);
      await this.q.reload();
    }
  }
  async markAll() {
    await api.notifications.read('all');
    await this.q.reload();
  }
  toggle(n: NotificationItem) {
    this.open.update((cur) => (cur === n.id ? null : n.id));
    void this.markRead(n);
  }
}

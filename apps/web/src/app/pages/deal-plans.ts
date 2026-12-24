import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { api, errorMessage, pagedQuery } from '../core/api';
import { I18n } from '../core/i18n';
import { LoadMore } from '../ui/paging';
import { PLAN_TONE } from '../ui/plan-bits';
import { Empty, Notice, PageHeader } from '../ui/ui';

/** Deals whose payment plan Operations has to add or fix, and all the others. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, Empty, LoadMore, Notice, PageHeader],
  host: { class: 'contents' },
  template: `
    <nv-page-header [title]="i.t('plans.title')" [subtitle]="i.t('plans.subtitle')" />
    <section class="panel min-w-0 overflow-hidden">
      <div class="flex gap-2 border-b border-line px-5 py-3">
        @for (t of [true, false]; track t) {
          <button type="button" class="btn btn-sm" [class]="todo() === t ? 'btn-primary' : 'btn-secondary'" [attr.aria-pressed]="todo() === t" (click)="todo.set(t)">{{ i.t(t ? 'plans.todo' : 'plans.allDeals') }}</button>
        }
      </div>
      @if (list.error() && !list.data()) {
        <nv-notice tone="error" class="m-4">{{ err(list.error()) }}</nv-notice>
      } @else if (!list.data()) {
        <nv-empty>{{ i.t('common.loading') }}</nv-empty>
      } @else if (!list.data()!.length) {
        <nv-empty>{{ i.t(todo() ? 'plans.noTodo' : 'common.noData') }}</nv-empty>
      } @else {
        <ul class="m-0 list-none p-0">
          @for (d of list.data(); track d.dealId) {
            <li class="border-b border-line last:border-b-0 hover:bg-sunken/50">
              <a class="flex flex-wrap items-start gap-x-6 gap-y-1 px-5 py-3 text-ink no-underline" [routerLink]="['/payment-plans', d.dealId]">
                <span class="min-w-0 flex-[1_1_260px]">
                  <span class="block font-semibold"><bdi>{{ d.clientName }}</bdi></span>
                  <span class="block text-[13px] text-ink-muted"><bdi>{{ d.unit }}</bdi>@if (d.project) { · <bdi>{{ d.project }}</bdi> } · {{ i.t('actions.' + d.kind) }}</span>
                  <span class="block text-xs text-ink-muted"><bdi>{{ d.salesmanName }}</bdi> · {{ i.dt(d.createdAt) }}</span>
                  @if (d.note) {
                    <span class="block text-[13px]"><bdi>{{ d.note }}</bdi></span>
                  }
                </span>
                <span class="chip" [class]="tone[d.status]">{{ i.t('plans.status.' + d.status) }}</span>
              </a>
            </li>
          }
        </ul>
        <nv-load-more class="border-t border-line" [shown]="list.data()!.length" [hasMore]="list.hasMore()" [loading]="list.loadingMore()" (more)="list.loadMore()" />
      }
    </section>
  `,
})
export class DealPlansPage {
  protected readonly i = inject(I18n);
  protected readonly tone = PLAN_TONE;
  protected readonly err = errorMessage;
  protected readonly todo = signal(true);
  protected readonly list = pagedQuery(() => ['deal-plans', this.todo()], (k, cursor) => api.plans.list({ todo: k[1] === true, cursor }), { idOf: (d) => d.dealId });
}

import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { COLLECT_VIEWS, fmtDay, fmtEgp, type CollectionItem, type CollectView } from '@nova/shared';
import { api, debounced, errorMessage, pagedQuery, query } from '../../core/api';
import { I18n } from '../../core/i18n';
import { LoadMore } from '../../ui/paging';
import { PLAN_TONE } from '../../ui/plan-bits';
import { Empty, Notice, PageHeader } from '../../ui/ui';

/** The accountant's work list: clients whose payment to the developer is due, the ones coming up, and plans not checked. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, RouterLink, Empty, LoadMore, Notice, PageHeader],
  host: { class: 'contents' },
  template: `
    <nv-page-header [title]="i.t('collect.title')" [subtitle]="i.t('collect.subtitle')" />
    <section class="panel min-w-0 overflow-hidden">
      <div class="flex flex-wrap items-center gap-2 border-b border-line px-5 py-3">
        @for (v of views; track v) {
          <button type="button" class="btn btn-sm" [class]="view() === v ? 'btn-primary' : 'btn-secondary'" [attr.aria-pressed]="view() === v" (click)="view.set(v)">
            {{ i.t('collect.view.' + v) }}
            @if (sum.data()?.[v]; as n) {
              <span class="tabular ms-1 opacity-80">{{ n }}</span>
            }
          </button>
        }
        <input class="input ms-auto w-72 max-md:ms-0 max-md:w-full" type="search" [placeholder]="i.t('collect.search')" [attr.aria-label]="i.t('collect.search')" [(ngModel)]="q" />
      </div>
      @if (list.error() && !list.data()) {
        <nv-notice tone="error" class="m-4">{{ err(list.error()) }}</nv-notice>
      } @else if (!list.data()) {
        <nv-empty>{{ i.t('common.loading') }}</nv-empty>
      } @else if (!list.data()!.length) {
        <nv-empty>{{ i.t(q() ? 'collect.noMatch' : 'collect.empty.' + view()) }}</nv-empty>
      } @else {
        <ul class="m-0 list-none p-0">
          @for (d of list.data(); track d.dealId) {
            <li class="border-b border-line last:border-b-0 hover:bg-sunken/50">
              <a class="flex flex-wrap items-start gap-x-6 gap-y-1 px-5 py-3 text-ink no-underline" [routerLink]="['/to-collect', d.dealId]">
                <span class="min-w-0 flex-[1_1_260px]">
                  <span class="block font-semibold"><bdi>{{ d.clientName }}</bdi></span>
                  <span class="block text-[13px] text-ink-muted"><bdi>{{ d.unit }}</bdi>@if (d.project) { · <bdi>{{ d.project }}</bdi> }@if (d.developer) { · <bdi>{{ d.developer }}</bdi> }</span>
                  @if (d.remind; as r) {
                    <span class="block text-[13px]">{{ i.t('collect.remindOn', { at: i.dt(r.at), reason: r.reason }) }}</span>
                  }
                </span>
                <span class="flex flex-col items-end gap-1 max-sm:items-start">
                  @if (d.next; as n) {
                    <span class="tabular font-semibold"><bdi dir="ltr">{{ egp(n.amount) }}</bdi> <span class="ms-1 font-normal text-ink-muted">{{ i.t('common.egp') }}</span></span>
                    <span class="text-[13px]" [class]="n.daysLate ? 'font-medium text-urgent' : 'text-ink-muted'">{{ i.t('collect.due', { day: day(n.dueDate, i.locale) }) }}@if (n.daysLate) { · {{ late(n) }} }</span>
                  }
                  @if (d.planStatus !== 'CHECKED') {
                    <span class="chip" [class]="tone[d.planStatus]">{{ i.t('plans.pick') }}: {{ i.t('plans.status.' + d.planStatus) }}</span>
                  }
                </span>
              </a>
            </li>
          }
        </ul>
        <nv-load-more class="border-t border-line" [shown]="list.data()!.length" [hasMore]="list.hasMore()" [loading]="list.loadingMore()" (more)="list.loadMore()" />
      }
    </section>
  `,
})
export class CollectListPage {
  protected readonly i = inject(I18n);
  protected readonly views = COLLECT_VIEWS;
  protected readonly tone = PLAN_TONE;
  protected readonly egp = fmtEgp;
  protected readonly day = fmtDay;
  protected readonly err = errorMessage;
  protected readonly view = signal<CollectView>('now');
  protected readonly q = signal('');
  private readonly qd = debounced(this.q);
  protected readonly sum = query(() => ['collect-summary'], () => api.collections.summary());
  protected readonly list = pagedQuery(
    () => ['collect', this.view(), this.qd()],
    (k, cursor) => api.collections.list({ view: k[1] as CollectView, q: String(k[2]) || undefined, cursor }),
    { idOf: (d) => d.dealId },
  );
  protected late = (n: NonNullable<CollectionItem['next']>) => (n.daysLate === 1 ? this.i.t('collect.late.one') : this.i.t('collect.late.many', { n: n.daysLate }));
}

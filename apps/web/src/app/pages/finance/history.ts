import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import type { FinanceEventItem } from '@nova/shared';
import { api, pagedQuery } from '../../core/api';
import { LoadMore } from '../../ui/paging';
import { Empty, Notice } from '../../ui/ui';
import { Books } from './books';

/** Who did what in the books, newest first. Nothing here can be changed. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Empty, LoadMore, Notice],
  host: { class: 'contents' },
  template: `
    <section class="panel min-w-0 overflow-hidden">
      @if (list.error() && !list.data()) {
        <nv-notice tone="error" class="m-4">{{ b.error(list.error()) }}</nv-notice>
      } @else if (!list.data()) {
        <nv-empty>{{ i.t('common.loading') }}</nv-empty>
      } @else {
        <ul class="m-0 list-none p-0">
          @for (e of list.data(); track e.id) {
            <li class="border-b border-line px-5 py-3 last:border-b-0">
              <div><bdi>{{ words(e) }}</bdi></div>
              <div class="text-[13px] text-ink-muted"><bdi>{{ e.actorName }}</bdi> · {{ i.dt(e.at) }}</div>
            </li>
          } @empty {
            <nv-empty>{{ i.t('fin.noHistory') }}</nv-empty>
          }
        </ul>
        <nv-load-more class="border-t border-line" [shown]="list.data()!.length" [hasMore]="list.hasMore()" [loading]="list.loadingMore()" (more)="list.loadMore()" />
      }
    </section>
  `,
})
export class HistoryPage {
  protected readonly b = inject(Books);
  protected readonly i = this.b.i;
  protected readonly list = pagedQuery(() => ['fin-history'], (_k, cursor) => api.finance.history({ cursor }));

  protected words(e: FinanceEventItem): string {
    const d = e.data as Record<string, string | number>;
    const ar = this.i.locale === 'ar';
    const vars: Record<string, string | number> = { ...d, name: ar ? d['nameAr'] : d['nameEn'], wasName: ar ? d['wasNameAr'] : d['wasNameEn'] };
    vars['who'] = d['shareRole'] ? this.i.t(`roles.${d['shareRole']}`) : (d['name'] ?? '');
    if (d['tax']) vars['taxName'] = this.i.t(`fin.tax.kind.${d['tax']}`);
    for (const k of ['month', 'from']) if (d[k]) vars[k] = this.b.month(String(d[k]));
    for (const k of ['fromDay', 'untilDay']) if (d[k]) vars[k] = this.b.day(String(d[k]));
    for (const k of ['memo', 'payee']) if (d[k]) vars[k] = this.b.text(String(d[k]));
    return this.i.t(`fin.ev.${e.type}`, vars);
  }
}

import { ChangeDetectionStrategy, Component, computed, inject, linkedSignal, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { fmtEgp, naturalBalance } from '@nova/shared';
import { api, query } from '../../core/api';
import { Icon } from '../../ui/icons';
import { Pager } from '../../ui/paging';
import { Empty, Notice, Stat } from '../../ui/ui';
import { Books } from './books';
import { MonthRangePicker, type MonthRange } from './range';

/** One account's entries, with the balance after each. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, Empty, Icon, MonthRangePicker, Notice, Pager, Stat],
  host: { class: 'contents' },
  template: `
    <div class="flex flex-wrap items-center gap-3">
      <a routerLink="/accounting/tree" class="grid h-11 w-11 place-items-center rounded-lg text-ink hover:bg-sunken" [attr.aria-label]="i.t('common.back')"><nv-icon name="arrow-left" /></a>
      <div class="min-w-0 flex-1">
        <div class="text-[13px] text-ink-muted">{{ i.t('fin.statementOf') }}</div>
        <h2 class="m-0 text-xl font-semibold">{{ q.data() ? q.data()!.account.code + ' ' + b.name(q.data()!.account) : '' }}</h2>
      </div>
      <nv-month-range [range]="range()" (rangeChange)="range.set($event); page.set(1)" />
    </div>
    @if (q.error() && !q.data()) {
      <nv-notice tone="error">{{ b.error(q.error()) }}</nv-notice>
    } @else if (!q.data()) {
      <nv-empty>{{ i.t('common.loading') }}</nv-empty>
    } @else {
      @let s = q.data()!;
      <section class="grid grid-cols-4 gap-4 max-lg:grid-cols-2 max-sm:grid-cols-1">
        <nv-stat [label]="i.t('fin.openingBalance')" [value]="egp(side(s.opening))" />
        <nv-stat [label]="i.t('fin.debit')" [value]="egp(s.debit)" />
        <nv-stat [label]="i.t('fin.credit')" [value]="egp(s.credit)" />
        <nv-stat [label]="i.t('fin.closingBalance')" [value]="egp(side(s.closing))" />
      </section>
      <section class="panel overflow-hidden">
        @if (!s.rows.length) {
          <nv-empty>{{ i.t('fin.noMoves') }}</nv-empty>
        } @else {
          <div class="overflow-x-auto">
            <table class="table-std">
              <thead>
                <tr><th>{{ i.t('fin.date') }}</th><th>{{ i.t('fin.number') }}</th><th>{{ i.t('fin.memo') }}</th><th class="text-end!">{{ i.t('fin.debit') }}</th><th class="text-end!">{{ i.t('fin.credit') }}</th><th class="text-end!">{{ i.t('fin.balance') }}</th></tr>
              </thead>
              <tbody>
                @for (r of s.rows; track $index) {
                  <tr>
                    <td class="whitespace-nowrap">{{ b.day(r.date) }}</td>
                    <td><a class="link" [routerLink]="['/accounting/entries', r.entryId]">{{ r.number }}</a></td>
                    <td class="min-w-48"><bdi>{{ b.text(r.memo) }}</bdi></td>
                    <td class="text-end whitespace-nowrap"><bdi dir="ltr">{{ r.amount > 0 ? egp(r.amount) : '' }}</bdi></td>
                    <td class="text-end whitespace-nowrap"><bdi dir="ltr">{{ r.amount < 0 ? egp(-r.amount) : '' }}</bdi></td>
                    <td class="text-end font-semibold whitespace-nowrap"><bdi dir="ltr">{{ egp(side(r.balance)) }}</bdi></td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
          @if (s.pages > 1) {
            <nv-pager class="border-t border-line" [page]="s.page" [pages]="s.pages" [hasNext]="s.page < s.pages" [loading]="q.loading()" (go)="page.set($event)" />
          }
        }
      </section>
    }
  `,
})
export class StatementPage {
  protected readonly b = inject(Books);
  protected readonly i = this.b.i;
  protected readonly egp = fmtEgp;
  private readonly id = toSignal(inject(ActivatedRoute).paramMap.pipe(map((p) => p.get('id')!)), { requireSync: true });
  /** The whole life of the books to start with. */
  protected readonly range = linkedSignal<MonthRange>(() => ({ from: this.b.books()!.startMonth, to: this.b.months()[0].value }));
  protected readonly page = signal(1);
  protected readonly q = query(
    () => ['fin-statement', this.id(), this.range().from, this.range().to, this.page()],
    () => api.finance.statement(this.id(), { ...this.range(), page: this.page() }),
  );
  private readonly type = computed(() => this.q.data()?.account.type ?? 'ASSET');
  protected readonly side = (n: number) => naturalBalance(this.type(), n);
}

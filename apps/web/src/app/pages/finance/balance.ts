import { ChangeDetectionStrategy, Component, computed, inject, linkedSignal, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { fmtEgp } from '@nova/shared';
import { api, query } from '../../core/api';
import { Empty, Notice } from '../../ui/ui';
import { Books } from './books';
import { MonthRangePicker, type MonthRange } from './range';

/** The trial balance: every account's opening, movement and closing. The two sides must match. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, Empty, MonthRangePicker, Notice],
  host: { class: 'contents' },
  template: `
    <section class="panel min-w-0 overflow-hidden">
      <div class="flex flex-wrap items-end gap-3 border-b border-line px-5 py-3">
        <nv-month-range [(range)]="range" />
        <button type="button" class="link h-10" [attr.aria-pressed]="hideEmpty()" (click)="hideEmpty.set(!hideEmpty())">{{ hideEmpty() ? i.t('fin.showZero') : i.t('fin.hideZero') }}</button>
      </div>
      @if (q.error() && !q.data()) {
        <nv-notice tone="error" class="m-4">{{ b.error(q.error()) }}</nv-notice>
      } @else if (!q.data()) {
        <nv-empty>{{ i.t('common.loading') }}</nv-empty>
      } @else {
        @let t = q.data()!.totals;
        <nv-notice class="mx-5 mt-4" [tone]="ok() ? 'success' : 'error'">{{ ok() ? i.t('fin.balanceOk') : i.t('fin.balanceBad') }}</nv-notice>
        @if (!rows().length) {
          <nv-empty>{{ i.t('fin.noMoves') }}</nv-empty>
        } @else {
          <div class="overflow-x-auto pt-4">
            <table class="table-std">
              <thead>
                <tr>
                  <th>{{ i.t('fin.account') }}</th>
                  <th class="text-end!">{{ i.t('fin.openingBalance') }}</th>
                  <th class="text-end!">{{ i.t('fin.debit') }}</th>
                  <th class="text-end!">{{ i.t('fin.credit') }}</th>
                  <th class="text-end!">{{ i.t('fin.closingBalance') }}</th>
                </tr>
              </thead>
              <tbody>
                @for (r of rows(); track r.accountId) {
                  <tr [class.font-semibold]="!r.isLeaf">
                    <td class="min-w-56" [style.padding-inline-start.px]="12 + r.depth * 16">
                      @if (r.isLeaf) {
                        <a class="text-ink no-underline hover:underline" [routerLink]="['/accounting/tree', r.accountId]">{{ r.code }} {{ b.name(r) }}</a>
                      } @else {
                        {{ r.code }} {{ b.name(r) }}
                      }
                    </td>
                    <td class="text-end whitespace-nowrap">{{ sided(r.opening) }}</td>
                    <td class="text-end whitespace-nowrap"><bdi dir="ltr">{{ r.debit ? egp(r.debit) : '' }}</bdi></td>
                    <td class="text-end whitespace-nowrap"><bdi dir="ltr">{{ r.credit ? egp(r.credit) : '' }}</bdi></td>
                    <td class="text-end whitespace-nowrap">{{ sided(r.closing) }}</td>
                  </tr>
                }
                <tr class="font-semibold">
                  <td>{{ i.t('fin.total') }}</td>
                  <td class="text-end"><bdi dir="ltr">{{ egp(t.opening) }}</bdi></td>
                  <td class="text-end whitespace-nowrap"><bdi dir="ltr">{{ egp(t.debit) }}</bdi></td>
                  <td class="text-end whitespace-nowrap"><bdi dir="ltr">{{ egp(t.credit) }}</bdi></td>
                  <td class="text-end"><bdi dir="ltr">{{ egp(t.closing) }}</bdi></td>
                </tr>
              </tbody>
            </table>
          </div>
        }
      }
    </section>
  `,
})
export class BalancePage {
  protected readonly b = inject(Books);
  protected readonly i = this.b.i;
  protected readonly egp = fmtEgp;
  protected readonly range = linkedSignal<MonthRange>(() => ({ from: this.b.books()!.startMonth, to: this.b.months()[0].value }));
  protected readonly hideEmpty = signal(true);
  protected readonly q = query(() => ['fin-balance', this.range().from, this.range().to], () => api.finance.trialBalance(this.range()));
  protected readonly rows = computed(() => (this.q.data()?.rows ?? []).filter((r) => !this.hideEmpty() || r.opening || r.debit || r.credit || r.closing));
  protected readonly ok = computed(() => {
    const t = this.q.data()?.totals;
    return !!t && t.debit === t.credit && t.opening === 0 && t.closing === 0;
  });
  /** "1,250.00 credit": which side a balance is on. */
  protected readonly sided = (n: number) => (n ? `${fmtEgp(Math.abs(n))} ${this.i.t(n > 0 ? 'fin.signDebit' : 'fin.signCredit')}` : '');
}

import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { fmtEgp, TAX_LISTS, type TaxLine, type TaxList } from '@nova/shared';
import { api, query } from '../../core/api';
import { Icon } from '../../ui/icons';
import { Select } from '../../ui/select';
import { Empty, Notice, Stat } from '../../ui/ui';
import { Books } from './books';

/** The tax of one month: the VAT to pay, the tax held back both ways, and the entries behind each number. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, Empty, Icon, Notice, Select, Stat],
  host: { class: 'contents' },
  template: `
    <div class="flex flex-wrap items-end gap-3">
      <a routerLink="/accounting/taxes" class="grid h-11 w-11 place-items-center rounded-lg text-ink hover:bg-sunken" [attr.aria-label]="i.t('common.back')"><nv-icon name="arrow-left" /></a>
      <div class="min-w-0 flex-[1_1_240px]"><h2 class="m-0 text-xl font-semibold">{{ i.t('fin.tax.month.title') }}</h2><p class="m-0 text-[13px] text-ink-muted">{{ i.t('fin.tax.month.hint') }}</p></div>
      <label class="field w-48">{{ i.t('fin.tax.month.month') }}<nv-select [options]="b.months()" [value]="month()" (valueChange)="go($event)" /></label>
    </div>
    @if (q.error() && !q.data()) {
      <nv-notice tone="error">{{ b.error(q.error()) }}</nv-notice>
    } @else if (q.data(); as m) {
      <section class="grid grid-cols-3 gap-4 max-md:grid-cols-1">
        <nv-stat [label]="i.t('fin.tax.month.charged')" [value]="egp(m.totals.charged)" />
        <nv-stat [label]="i.t('fin.tax.month.claimable')" [value]="egp(m.claimable)" />
        <nv-stat [label]="i.t(m.vatDue < 0 ? 'fin.tax.month.carry' : 'fin.tax.month.due')" [value]="egp(abs(m.vatDue))" />
      </section>
      @if (m.totals.bought - m.claimable; as missing) {
        <nv-notice tone="warn">{{ i.t('fin.tax.month.missing', { amount: egp(missing) }) }}</nv-notice>
      }
      @for (k of lists; track k) {
        <section class="panel overflow-hidden">
          <div class="flex flex-wrap items-baseline justify-between gap-x-6 px-5 py-3">
            <h3 class="m-0 text-base font-semibold">{{ i.t('fin.tax.month.list.' + k) }}</h3>
            <b class="tabular"><bdi dir="ltr">{{ egp(m.totals[k]) }}</bdi></b>
          </div>
          <ul class="m-0 list-none p-0">
            @for (l of rows()[k]; track l.entryId) {
              <li class="flex flex-wrap items-center gap-x-6 gap-y-1 border-t border-line px-5 py-3">
                <span class="min-w-0 flex-[1_1_240px]">
                  <a class="link" [routerLink]="['/accounting/entries', l.entryId]"><bdi>{{ l.party ?? l.memo }}</bdi></a>
                  <span class="block text-[13px] text-ink-muted">{{ b.day(l.date) }}@if (l.party) { · <bdi>{{ l.memo }}</bdi> }</span>
                  @if (k === 'held') {
                    <span class="block text-[13px] text-ink-muted">@if (l.kind) {{{ i.t('fin.sup.hold.kind.' + l.kind) }} · }{{ l.taxNumber ? i.t('fin.tax.month.taxNumber', { n: l.taxNumber }) : i.t('fin.tax.month.noTaxNumber') }}</span>
                  }
                  @if (l.invoice; as v) {
                    <a class="link block text-[13px]" [routerLink]="['/accounting/suppliers/invoices', v.id]">{{ i.t('fin.tax.month.invoice', { n: v.number }) }}</a>
                  }
                </span>
                @if (k === 'bought' && !l.taxId) {
                  <span class="chip bg-clock-soft text-clock-ink">{{ i.t('fin.tax.month.noId') }}</span>
                }
                <span class="tabular text-end"><bdi dir="ltr">{{ egp(l.amount) }}</bdi></span>
              </li>
            } @empty {
              <li class="border-t border-line px-5 py-3 text-ink-muted">{{ i.t('fin.tax.month.none') }}</li>
            }
          </ul>
        </section>
      }
      <section class="panel overflow-hidden">
        <h3 class="m-0 px-5 py-3 text-base font-semibold">{{ i.t('fin.tax.month.balances') }}</h3>
        <dl class="m-0">
          @for (k of balances; track k) {
            <div class="flex flex-wrap justify-between gap-x-6 border-t border-line px-5 py-3"><dt>{{ i.t('fin.tax.month.b.' + k) }}</dt><dd class="tabular m-0 font-semibold"><bdi dir="ltr">{{ egp(m.balances[k]) }}</bdi></dd></div>
          }
        </dl>
        @if (b.canWrite()) {
          <p class="m-0 border-t border-line px-5 py-3 text-[13px] text-ink-muted">{{ i.t('fin.tax.month.set') }}</p>
        }
      </section>
    } @else {
      <nv-empty>{{ i.t('common.loading') }}</nv-empty>
    }
  `,
})
export class TaxMonthPage {
  protected readonly b = inject(Books);
  protected readonly i = this.b.i;
  private readonly router = inject(Router);
  private readonly params = toSignal(inject(ActivatedRoute).queryParamMap, { requireSync: true });
  protected readonly egp = fmtEgp;
  protected readonly abs = Math.abs;
  protected readonly lists = TAX_LISTS;
  protected readonly balances = ['vatToPay', 'heldToPay', 'vatToRecover', 'withheld'] as const;
  protected readonly month = computed(() => this.params().get('month') ?? this.b.lastMonth());
  protected readonly q = query(() => ['fin-entries', 'tax-month', this.month()], (k) => api.finance.taxMonth(String(k[2])));
  /** Purchases that still need their Tax Authority ID come first. */
  protected readonly rows = computed(() => {
    const l = this.q.data()!.lists;
    return { ...l, bought: [...l.bought].sort((x, y) => Number(!!x.taxId) - Number(!!y.taxId)) } satisfies Record<TaxList, TaxLine[]>;
  });
  protected go = (month: string) => void this.router.navigate([], { queryParams: { month } });
}

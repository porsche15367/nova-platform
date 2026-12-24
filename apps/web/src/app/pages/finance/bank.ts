import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { fmtEgp, type BankCheck } from '@nova/shared';
import { api, query } from '../../core/api';
import { Select } from '../../ui/select';
import { Empty, Notice } from '../../ui/ui';
import { Books } from './books';

/** Each cash and bank account for one month: checked against its statement, or not yet. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, Empty, Notice, Select],
  host: { class: 'contents' },
  template: `
    <div class="flex flex-wrap items-end justify-between gap-3">
      <p class="m-0 max-w-xl text-ink-muted">{{ i.t('fin.bank.hint') }}</p>
      <label class="field w-48">{{ i.t('fin.month') }}<nv-select [options]="b.months()" [value]="month()" (valueChange)="go($event)" /></label>
    </div>
    <section class="panel min-w-0 overflow-hidden">
      @if (q.error() && !q.data()) {
        <nv-notice tone="error" class="m-4">{{ b.error(q.error()) }}</nv-notice>
      } @else if (!q.data()) {
        <nv-empty>{{ i.t('common.loading') }}</nv-empty>
      } @else {
        <ul class="m-0 list-none p-0">
          @for (c of q.data(); track c.account.id) {
            <li class="border-b border-line last:border-b-0 hover:bg-sunken/50">
              <a class="flex flex-wrap items-center gap-x-8 gap-y-2 px-5 py-4 text-ink no-underline" [routerLink]="['/accounting/bank', c.account.id]" [queryParams]="{ month: month() }">
                <span class="min-w-0 flex-[1_1_200px] font-semibold">{{ c.account.code }} {{ b.name(c.account) }}</span>
                <span class="w-40"><span class="block text-[13px] text-ink-muted">{{ i.t('fin.bank.books') }}</span><bdi class="tabular" dir="ltr">{{ egp(c.books) }}</bdi></span>
                <span class="w-40"><span class="block text-[13px] text-ink-muted">{{ i.t(c.cashBox ? 'fin.bank.counted' : 'fin.bank.closing') }}</span><bdi class="tabular" dir="ltr">{{ c.closing === null ? '—' : egp(c.closing) }}</bdi></span>
                <span class="chip" [class]="c.done ? (c.gap ? 'bg-urgent-soft! text-urgent!' : 'bg-positive-soft! text-positive!') : 'bg-clock-soft! text-clock-ink!'">{{ i.t(state(c)) }}</span>
              </a>
            </li>
          }
        </ul>
      }
    </section>
  `,
})
export class BankPage {
  protected readonly b = inject(Books);
  protected readonly i = this.b.i;
  private readonly router = inject(Router);
  private readonly params = toSignal(inject(ActivatedRoute).queryParamMap, { requireSync: true });
  protected readonly egp = fmtEgp;
  protected readonly month = computed(() => this.params().get('month') ?? this.b.lastMonth());
  protected readonly q = query(() => ['fin-bank', this.month()], (k) => api.finance.bankChecks(String(k[1])));
  protected go = (month: string) => void this.router.navigate([], { queryParams: { month } });
  protected state = (c: BankCheck) => (c.done ? 'fin.bank.done' : c.closing === null ? 'fin.bank.notYet' : 'fin.bank.going');
}

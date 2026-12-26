import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { CHEQUE_DIRECTIONS, fmtEgp, profitLoss } from '@nova/shared';
import { api, query } from '../../core/api';
import { Session } from '../../core/session';
import { Select } from '../../ui/select';
import { Empty, Notice, Stat } from '../../ui/ui';
import { Books } from './books';

/** One month for the CEO: what moved, whether the bank agrees, and what is out of the ordinary. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, Empty, Notice, Select, Stat],
  host: { class: 'contents' },
  template: `
    <div class="flex flex-wrap items-center justify-between gap-3">
      <h2 class="m-0 text-xl font-semibold">{{ i.t('fin.sum.title', { month: b.month(month()) }) }}</h2>
      <nv-select class="w-48" [ariaLabel]="i.t('fin.month')" [options]="b.months()" [value]="month()" (valueChange)="go($event)" />
    </div>
    @if (q.error() && !q.data()) {
      <nv-notice tone="error">{{ b.error(q.error()) }}</nv-notice>
    } @else if (!q.data()) {
      <nv-empty>{{ i.t('common.loading') }}</nv-empty>
    } @else {
      @let s = q.data()!;
      <section class="grid grid-cols-3 gap-4 max-md:grid-cols-1">
        <nv-stat [label]="i.t('fin.sum.inn')" [value]="egp(s.moneyIn)" />
        <nv-stat [label]="i.t('fin.sum.out')" [value]="egp(s.moneyOut)" />
        <nv-stat [label]="i.t('fin.sum.balance')" [value]="egp(s.balance)" />
      </section>
      <p class="m-0 text-[13px] text-ink-muted">{{ i.t('fin.sum.inOutHint') }}</p>
      @if (profit(); as p) {
        <a class="panel flex flex-wrap items-center justify-between gap-x-6 gap-y-1 px-5 py-3 text-ink no-underline hover:bg-sunken/50" routerLink="/accounting/reports" [queryParams]="{ month: month() }">
          <span class="font-medium">{{ i.t(p.amount < 0 ? 'fin.rep.lossOf' : 'fin.rep.profitOf') }}</span>
          <bdi class="tabular font-semibold" dir="ltr" [class.text-urgent]="p.amount < 0">{{ egp(abs(p.amount)) }}</bdi>
        </a>
      }
      <section class="panel overflow-hidden">
        <h3 class="m-0 px-5 py-3 text-base font-semibold">{{ i.t('fin.sum.bank') }}</h3>
        @for (c of s.banks; track c.account.id) {
          <div class="border-t border-line px-5 py-3">
            <a class="flex flex-wrap items-center gap-x-6 gap-y-1 text-ink no-underline" [routerLink]="['/accounting/bank', c.account.id]" [queryParams]="{ month: month() }">
              <span class="min-w-0 flex-[1_1_200px] font-medium">{{ b.name(c.account) }}</span>
              <bdi class="tabular" dir="ltr">{{ egp(c.books) }}</bdi>
              @let same = c.gap === 0 && !c.bankOnly.count && !c.booksOnly.count;
              <span class="chip" [class]="!c.done ? 'bg-clock-soft! text-clock-ink!' : same ? 'bg-positive-soft! text-positive!' : 'bg-urgent-soft! text-urgent!'">{{ i.t(!c.done ? 'fin.sum.notChecked' : same ? 'fin.sum.agrees' : 'fin.sum.differs') }}</span>
            </a>
            @if (c.gap) {
              <p class="m-0 mt-1 text-[13px] text-urgent">{{ i.t('fin.sum.gap', { amount: egp(abs(c.gap)) }) }}</p>
            }
            @if (c.closing !== null) {
              @for (g of [{ key: 'fin.bank.bankOnly', n: c.bankOnly.count, lines: c.bankOnlyLines }, { key: 'fin.bank.booksOnly', n: c.booksOnly.count, lines: c.booksOnlyLines }]; track g.key) {
                @if (g.n) {
                  <div class="mt-2 text-[13px]">
                    <div class="font-medium">{{ i.t(g.key) }}</div>
                    <ul class="m-0 list-none p-0 text-ink-muted">
                      @for (l of g.lines.slice(0, 10); track l.id) {
                        <li class="flex justify-between gap-4 py-0.5"><span class="min-w-0"><bdi>{{ b.text(l.description) }}</bdi>, {{ b.day(l.date) }}</span><bdi class="tabular whitespace-nowrap" dir="ltr">{{ egp(l.amount) }}</bdi></li>
                      }
                      @if (g.n > 10) {
                        <li>{{ i.t('fin.sum.more', { n: g.n - 10 }) }}</li>
                      }
                    </ul>
                  </div>
                }
              }
            }
          </div>
        }
      </section>
      <section class="panel overflow-hidden">
        <h3 class="m-0 px-5 py-3 text-base font-semibold">{{ i.t('fin.sum.unusual') }}</h3>
        @for (g of unusual(); track g.key) {
          <div class="border-t border-line px-5 py-3">
            <div class="text-[13px] font-medium text-ink-muted">{{ i.t('fin.sum.' + g.key) }} ({{ g.rows.length }})</div>
            <ul class="m-0 mt-1 list-none p-0">
              @for (r of g.rows; track $index) {
                <li class="flex flex-wrap justify-between gap-x-6 py-1">
                  <span class="min-w-0">
                    @if (r.link) {
                      <a class="link" [routerLink]="r.link"><bdi>{{ r.title }}</bdi></a>
                    } @else {
                      <bdi>{{ r.title }}</bdi>
                    }
                    <span class="block text-[13px] text-ink-muted"><bdi>{{ r.detail }}</bdi></span>
                  </span>
                  @if (r.amount !== undefined) {
                    <bdi class="tabular font-semibold" dir="ltr">{{ egp(r.amount) }}</bdi>
                  }
                </li>
              }
            </ul>
          </div>
        } @empty {
          <p class="m-0 border-t border-line px-5 py-3 text-ink-muted">{{ i.t('fin.sum.nothing') }}</p>
        }
      </section>
      <section class="panel overflow-hidden">
        <h3 class="m-0 px-5 py-3 text-base font-semibold">{{ i.t('fin.sum.waiting') }}</h3>
        @for (d of directions; track d) {
          <a class="flex flex-wrap items-center justify-between gap-x-6 gap-y-1 border-t border-line px-5 py-3 text-ink no-underline hover:bg-sunken/50" routerLink="/accounting/cheques">
            <span>{{ i.t('fin.sum.cheques' + d) }} ({{ s.cheques[d].waiting }})@if (s.cheques[d].due) { <span class="ms-2 text-[13px] text-urgent">{{ i.t('fin.chq.dueNow', { n: s.cheques[d].due }) }}</span> }</span>
            <bdi class="tabular font-semibold" dir="ltr">{{ egp(s.cheques[d].amount) }}</bdi>
          </a>
        }
        <a class="flex flex-wrap items-center justify-between gap-x-6 gap-y-1 border-t border-line px-5 py-3 text-ink no-underline hover:bg-sunken/50" routerLink="/accounting/staff-cash">
          <span>{{ i.t('fin.sum.staff') }} ({{ s.staffCash.open }})@if (s.staffCash.late) { <span class="ms-2 text-[13px] text-urgent">{{ i.t('fin.staff.late') }}: {{ s.staffCash.late }}</span> }</span>
          <bdi class="tabular font-semibold" dir="ltr">{{ egp(s.staffCash.left) }}</bdi>
        </a>
        @if (late.data(); as l) {
          <a class="flex justify-between gap-6 border-t border-line px-5 py-3 text-ink no-underline hover:bg-sunken/50" routerLink="/to-collect"><span>{{ i.t('fin.sum.late') }}</span><b class="tabular font-semibold">{{ l.now }}</b></a>
        }
      </section>
    }
  `,
})
export class SummaryPage {
  protected readonly b = inject(Books);
  protected readonly i = this.b.i;
  private readonly s = inject(Session);
  private readonly router = inject(Router);
  private readonly params = toSignal(inject(ActivatedRoute).queryParamMap, { requireSync: true });
  protected readonly egp = fmtEgp;
  protected readonly abs = Math.abs;
  protected readonly directions = CHEQUE_DIRECTIONS;
  protected readonly month = computed(() => this.params().get('month') ?? this.b.lastMonth());
  protected readonly q = query(() => ['fin-summary', this.month()], (k) => api.finance.monthSummary(String(k[1])));
  private readonly trial = query(() => ['fin-balance', this.month(), this.month()], (k) => api.finance.trialBalance({ from: String(k[1]), to: String(k[2]) }));
  protected readonly profit = computed(() => (this.trial.data() ? profitLoss(this.trial.data()!).profit : null));
  /** From the sales side, for a company that has it. */
  protected readonly late = query(() => (this.s.modules().has('brokerage') ? ['collect-summary'] : null), () => api.collections.summary());
  protected go = (month: string) => void this.router.navigate([], { queryParams: { month } });

  protected readonly unusual = computed(() => {
    const s = this.q.data();
    if (!s) return [];
    const { t, dt } = { t: this.i.t.bind(this.i), dt: this.i.dt.bind(this.i) };
    type Line = { title: string; detail: string; amount?: number; link?: string[] };
    const groups: Array<{ key: string; rows: Line[] }> = [
      { key: 'standIns', rows: s.standIns.map((x) => ({ title: this.b.text(x.payee), detail: `${t('fin.sum.standIn', { by: x.byName, forName: x.forName })}, ${dt(x.at)}`, amount: x.amount, link: ['/accounting/payments', x.paymentId] })) },
      { key: 'reversals', rows: s.reversals.map((x) => ({ title: t('fin.sum.undid', { n: x.number, m: x.undoes }), detail: `${this.b.text(x.memo)}, ${x.byName}`, amount: x.amount, link: ['/accounting/entries', x.entryId] })) },
      { key: 'reopened', rows: s.reopened.map((x) => ({ title: this.b.month(x.month), detail: `${x.reason}, ${x.byName}, ${dt(x.at)}` })) },
      { key: 'newAccounts', rows: s.newAccounts.map((x) => ({ title: `${x.code} ${this.b.name(x)}`, detail: `${x.byName}, ${dt(x.at)}` })) },
      { key: 'bounced', rows: s.bounced.map((x) => ({ title: `${t('fin.chq.title', { n: x.number })}, ${x.party}`, detail: `${t('fin.chq.' + x.direction)}, ${this.b.day(x.date)}`, amount: x.amount, link: ['/accounting/cheques', x.id] })) },
    ];
    return groups.filter((g) => g.rows.length);
  });
}

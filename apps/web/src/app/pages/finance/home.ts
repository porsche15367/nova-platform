import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { fmtEgp, profitLoss, type PaymentStatus } from '@nova/shared';
import { api, query } from '../../core/api';
import { Session } from '../../core/session';
import { Empty, Notice, Stat } from '../../ui/ui';
import { Approver } from './approver';
import { Books } from './books';

/** As many payments as are counted here. More than that shows as "50+". */
const COUNTED = 50;
const LISTED = 5;

interface Task {
  key: string;
  n: number;
  more?: boolean;
  amount?: number;
  link: string;
  params?: Record<string, string>;
}

/** Where Finance opens: what the accountant should do today, or what the CEO should decide and how last month went. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Approver, RouterLink, Empty, Notice, Stat],
  host: { class: 'contents' },
  template: `
    @if (failed(); as e) {
      <nv-notice tone="error">{{ b.error(e) }}</nv-notice>
    }
    @if (b.canWrite()) {
      <section class="panel overflow-hidden">
        <h2 class="m-0 px-5 py-3 text-base font-semibold">{{ i.t('fin.home.todo') }}</h2>
        <ul class="m-0 list-none p-0">
          @for (t of tasks(); track t.key) {
            <li class="border-t border-line">
              <a class="flex min-h-14 flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3 text-ink no-underline hover:bg-sunken/50" [routerLink]="t.link" [queryParams]="t.params">
                <span class="tabular min-w-9 rounded-full bg-clock-soft px-2 py-0.5 text-center text-[13px] font-semibold text-clock-ink">{{ t.n }}{{ t.more ? '+' : '' }}</span>
                <span class="min-w-0 flex-1">{{ i.t('fin.home.task.' + t.key) }}</span>
                @if (t.amount) {
                  <bdi class="tabular font-semibold" dir="ltr">{{ egp(t.amount) }}</bdi>
                }
              </a>
            </li>
          } @empty {
            <li class="border-t border-line"><nv-empty>{{ i.t(loading() ? 'common.loading' : 'fin.home.clear') }}</nv-empty></li>
          }
        </ul>
      </section>
      <section class="flex flex-wrap items-center gap-2">
        <h2 class="m-0 me-2 text-base font-semibold">{{ i.t('fin.home.start') }}</h2>
        <a class="btn btn-secondary" routerLink="/accounting/payments/new">{{ i.t('fin.newPayment') }}</a>
        <a class="btn btn-secondary" routerLink="/accounting/suppliers/invoices/new">{{ i.t('fin.sup.add') }}</a>
        @if (sells) {
          <a class="btn btn-secondary" routerLink="/accounting/commissions/receive">{{ i.t('fin.com.receive') }}</a>
        }
        <a class="btn btn-secondary" routerLink="/accounting/payments/new" [queryParams]="{ staff: 1 }">{{ i.t('fin.staff.give') }}</a>
      </section>
    } @else {
      @if (b.approver.data() && !b.approver.data()!.approver) {
        <nv-approver />
      }
      <section class="panel overflow-hidden">
        <div class="flex flex-wrap items-center justify-between gap-x-6 gap-y-1 px-5 py-3">
          <h2 class="m-0 text-base font-semibold">{{ i.t(approves() ? 'fin.home.approve' : 'fin.home.waiting') }}</h2>
          @if (b.approver.data()?.pending; as n) {
            <a class="link" routerLink="/accounting/payments" [queryParams]="{ status: 'PENDING' }">{{ i.t('fin.home.all', { n }) }}</a>
          }
        </div>
        <ul class="m-0 list-none p-0">
          @for (p of pending.data()?.items; track p.id) {
            <li class="border-t border-line">
              <a class="flex flex-wrap items-center gap-x-6 gap-y-1 px-5 py-3 text-ink no-underline hover:bg-sunken/50" [routerLink]="['/accounting/payments', p.id]">
                <span class="min-w-0 flex-[1_1_220px]"><span class="block font-semibold"><bdi>{{ b.text(p.payee) }}</bdi></span><span class="block text-[13px] text-ink-muted"><bdi>{{ b.text(p.memo) }}</bdi></span></span>
                <bdi class="tabular font-semibold" dir="ltr">{{ egp(p.amount) }}</bdi>
              </a>
            </li>
          } @empty {
            <li class="border-t border-line"><nv-empty>{{ i.t(pending.data() ? 'fin.home.noneWaiting' : 'common.loading') }}</nv-empty></li>
          }
        </ul>
        @if (rates(); as n) {
          <a class="block border-t border-line px-5 py-3 font-semibold text-action no-underline hover:bg-sunken/50" routerLink="/accounting/commissions/team">{{ i.t('fin.home.rates', { n }) }}</a>
        }
      </section>
      <section class="flex flex-col gap-3">
        <div class="flex flex-wrap items-center justify-between gap-x-6 gap-y-1">
          <h2 class="m-0 text-base font-semibold">{{ i.t('fin.sum.title', { month: b.month(b.lastMonth()) }) }}</h2>
          <a class="link" routerLink="/accounting/summary">{{ i.t('fin.home.summary') }}</a>
        </div>
        @if (month.data(); as m) {
          <div class="grid grid-cols-4 gap-4 max-xl:grid-cols-2 max-sm:grid-cols-1">
            <nv-stat [label]="i.t('fin.sum.inn')" [value]="egp(m.moneyIn)" />
            <nv-stat [label]="i.t('fin.sum.out')" [value]="egp(m.moneyOut)" />
            <nv-stat [label]="i.t('fin.sum.balance')" [value]="egp(m.balance)" />
            @if (profit(); as p) {
              <nv-stat [label]="i.t(p.amount < 0 ? 'fin.rep.loss' : 'fin.rep.profit')" [value]="egp(p.amount)" />
            }
          </div>
        } @else {
          <nv-empty>{{ i.t('common.loading') }}</nv-empty>
        }
      </section>
    }
  `,
})
export class FinanceHomePage {
  protected readonly b = inject(Books);
  protected readonly i = this.b.i;
  protected readonly sells = inject(Session).modules().has('brokerage');
  protected readonly egp = fmtEgp;
  protected readonly approves = computed(() => !!this.b.approver.data()?.canApprove);

  // The accountant.
  private readonly write = this.b.canWrite();
  private readonly counted = (status: PaymentStatus) => query(() => (this.write ? ['fin-payments', status, 'count'] : null), () => api.finance.payments({ status, limit: COUNTED }));
  private readonly collect = query(() => (this.write && this.sells ? ['collect-summary'] : null), () => api.collections.summary());
  private readonly com = query(() => (this.write && this.sells ? ['fin-com-summary'] : null), () => api.finance.commissionSummary());
  private readonly approved = this.counted('APPROVED');
  private readonly rejected = this.counted('REJECTED');
  private readonly regulars = query(() => (this.write ? ['fin-regulars'] : null), () => api.finance.regulars());
  private readonly invoices = query(() => (this.write ? ['fin-invoices', 'OVERDUE', 'count'] : null), () => api.finance.invoices({ filter: 'OVERDUE', limit: COUNTED }));
  private readonly staff = query(() => (this.write ? ['fin-staff-summary'] : null), () => api.finance.staffCashSummary());
  private readonly cheques = query(() => (this.write ? ['fin-cheque-summary'] : null), () => api.finance.chequeSummary());
  private readonly bank = query(() => (this.write ? ['fin-bank', this.b.lastMonth()] : null), (k) => api.finance.bankChecks(String(k[1])));

  // The CEO and the GM.
  protected readonly pending = query(() => (this.write ? null : ['fin-payments', 'PENDING', 'first']), () => api.finance.payments({ status: 'PENDING', limit: LISTED }));
  private readonly team = query(() => (!this.write && this.sells ? ['fin-team-rates'] : null), () => api.finance.teamRates());
  protected readonly rates = computed(() => this.team.data()?.pending.length ?? 0);
  protected readonly month = query(() => (this.write ? null : ['fin-summary', this.b.lastMonth()]), (k) => api.finance.monthSummary(String(k[1])));
  private readonly trial = query(() => (this.write ? null : ['fin-balance', this.b.lastMonth(), this.b.lastMonth()]), (k) => api.finance.trialBalance({ from: String(k[1]), to: String(k[2]) }));
  protected readonly profit = computed(() => (this.trial.data() ? profitLoss(this.trial.data()!).profit : null));

  private readonly all = [this.collect, this.com, this.approved, this.rejected, this.regulars, this.invoices, this.staff, this.cheques, this.bank, this.pending, this.team, this.month, this.trial];
  protected readonly loading = computed(() => this.all.some((q) => q.loading() && !q.data()));
  protected readonly failed = computed(() => this.all.find((q) => q.error() && !q.data())?.error() ?? null);

  protected readonly tasks = computed<Task[]>(() => {
    const sum = (l: Array<{ amount: number }> | undefined) => (l ?? []).reduce((n, x) => n + x.amount, 0);
    const page = (key: string, p: { items: Array<{ amount: number }>; nextCursor: string | null } | undefined, link: string, params: Record<string, string>): Task => ({ key, n: p?.items.length ?? 0, more: !!p?.nextCursor, amount: p?.nextCursor ? undefined : sum(p?.items), link, params });
    const due = (this.regulars.data() ?? []).filter((r) => r.due);
    const c = this.cheques.data();
    const com = this.com.data();
    const commission = (key: string, n: number | undefined, view: string): Task => ({ key, n: n ?? 0, link: '/accounting/commissions', params: { view } });
    const late = (this.invoices.data()?.items ?? []).map((v) => ({ amount: v.amount - v.paid }));
    return [
      { key: 'collect', n: this.collect.data()?.now ?? 0, link: '/to-collect' },
      commission('commission', com?.ready, 'READY'),
      commission('missing', com?.missing, 'MISSING'),
      commission('vat', com?.vat, 'VAT'),
      commission('shares', com?.shares, 'SHARES'),
      page('approved', this.approved.data(), '/accounting/payments', { status: 'APPROVED' }),
      page('rejected', this.rejected.data(), '/accounting/payments', { status: 'REJECTED' }),
      { key: 'regular', n: due.length, amount: sum(due), link: '/accounting/payments/regular' },
      page('invoices', this.invoices.data() && { items: late, nextCursor: this.invoices.data()!.nextCursor }, '/accounting/suppliers', { filter: 'OVERDUE' }),
      { key: 'team', n: com?.payTeam ?? 0, link: '/accounting/commissions/pay-team' },
      { key: 'cheques', n: c ? c.IN.due + c.OUT.due : 0, link: '/accounting/cheques' },
      { key: 'staff', n: this.staff.data()?.late ?? 0, link: '/accounting/staff-cash' },
      { key: 'bank', n: (this.bank.data() ?? []).filter((x) => !x.done).length, link: '/accounting/bank' },
    ].filter((t) => t.n > 0);
  });
}

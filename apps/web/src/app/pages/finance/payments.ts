import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { fmtEgp, PAYMENT_STATUSES, type PaymentItem, type PaymentStatus } from '@nova/shared';
import { api, debounced, pagedQuery, query } from '../../core/api';
import { LoadMore } from '../../ui/paging';
import { Select, type SelectOption } from '../../ui/select';
import { Empty, Notice } from '../../ui/ui';
import { Approver } from './approver';
import { Books } from './books';
import { Decide, PAY_TONE } from './decide';

/** Money going out: what waits for the CEO, what is approved and ready to pay, and what was paid. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Approver, FormsModule, RouterLink, Empty, LoadMore, Notice, Select],
  host: { class: 'contents' },
  template: `
    <nv-approver />
    <section class="panel min-w-0 overflow-hidden">
      <div class="flex flex-wrap items-center gap-3 border-b border-line px-5 py-3">
        <input class="input w-64 max-sm:w-full" type="search" [placeholder]="i.t('fin.searchPayments')" [attr.aria-label]="i.t('fin.searchPayments')" [(ngModel)]="q" />
        <nv-select class="w-56" [ariaLabel]="i.t('common.status')" [options]="statuses" [(ngModel)]="status" />
        <a class="btn btn-secondary ms-auto" routerLink="/accounting/payments/regular">{{ i.t('fin.reg.title') }}
          @if (dueRegulars(); as n) {
            <span class="rounded-full bg-clock-soft px-2 text-xs font-semibold text-clock-ink">{{ i.t('fin.reg.dueN', { n }) }}</span>
          }
        </a>
        @if (b.canWrite()) {
          <a class="btn btn-primary" routerLink="/accounting/payments/new">{{ i.t('fin.newPayment') }}</a>
        }
      </div>
      @if (error()) {
        <nv-notice tone="error" class="m-4">{{ error() }}</nv-notice>
      }
      @if (canApprove() && waiting().length) {
        <div class="flex flex-wrap items-center gap-3 border-b border-line bg-sunken px-5 py-3">
          <label class="flex min-h-11 cursor-pointer items-center gap-2 font-medium"><input type="checkbox" class="h-5 w-5 accent-action" [checked]="all()" (change)="toggleAll()" />{{ i.t('fin.selectAll') }}</label>
          @if (chosen().length) {
            <span class="text-ink-muted">{{ i.t('fin.selected', { n: chosen().length, amount: egp(chosenTotal()) }) }}</span>
            <span class="ms-auto flex gap-2">
              <button type="button" class="btn btn-primary" [disabled]="busy()" (click)="decide('APPROVED')">{{ i.t('fin.approve') }}</button>
              <button type="button" class="btn btn-move" [disabled]="busy()" (click)="decide('REJECTED')">{{ i.t('fin.reject') }}</button>
            </span>
          }
        </div>
      }
      @if (list.error() && !list.data()) {
        <nv-notice tone="error" class="m-4">{{ b.error(list.error()) }}</nv-notice>
      } @else if (!list.data()) {
        <nv-empty>{{ i.t('common.loading') }}</nv-empty>
      } @else if (!list.data()!.length) {
        <nv-empty>{{ i.t(status() === 'PENDING' && !q() ? 'fin.nothingPending' : q() || status() ? 'fin.noPayMatch' : 'fin.noPayments') }}</nv-empty>
      } @else {
        <ul class="m-0 list-none p-0">
          @for (p of list.data(); track p.id) {
            <li class="flex items-start gap-3 border-b border-line px-5 py-3 last:border-b-0 hover:bg-sunken/50">
              @if (canApprove() && p.status === 'PENDING') {
                <input type="checkbox" class="mt-1 h-5 w-5 shrink-0 cursor-pointer accent-action" [attr.aria-label]="i.t('fin.selectOne', { n: p.number })" [checked]="picked().has(p.id)" (change)="toggle(p.id)" />
              }
              <a class="flex min-w-0 flex-1 flex-wrap items-start gap-x-6 gap-y-1 text-ink no-underline" [routerLink]="['/accounting/payments', p.id]">
                <span class="min-w-0 flex-[1_1_240px]">
                  <span class="block font-semibold"><bdi>{{ b.text(p.payee) }}</bdi></span>
                  <span class="block text-[13px] text-ink-muted"><bdi>{{ b.text(p.memo) }}</bdi></span>
                  <span class="block text-xs text-ink-muted">
                    {{ i.t('fin.paymentN', { n: p.number }) }} · {{ p.moneyAccount ? b.name(p.moneyAccount) + ' · ' : '' }}{{ p.paidOn ? i.t('fin.paidOn') + ' ' + b.day(p.paidOn) : i.dt(p.createdAt) }}
                    @if (p.decision?.forName) {
                      · <bdi>{{ p.decision!.byName }}</bdi>, {{ i.t('fin.standingFor', { name: p.decision!.forName! }) }}
                    }
                  </span>
                </span>
                <span class="flex flex-wrap items-center gap-2">
                  @if (p.cheque) {
                    <span class="chip">{{ i.t('fin.chequeChip') }} <bdi dir="ltr">{{ p.cheque.number }}</bdi></span>
                  }
                  @if (p.unusual) {
                    <span class="chip bg-clock-soft! text-clock-ink!">{{ i.t('fin.com.pay.unusual') }}</span>
                  }
                  @if (p.alreadyPaid && p.status !== 'PAID') {
                    <span class="chip bg-clock-soft! text-clock-ink!">{{ i.t('fin.alreadyPaid') }}</span>
                  }
                  <span class="chip" [class]="tone[p.status]">{{ i.t('fin.payStatus.' + p.status) }}</span>
                  <bdi class="tabular min-w-24 text-end font-semibold" dir="ltr">{{ egp(p.amount) }}</bdi>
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
export class PaymentsPage {
  protected readonly b = inject(Books);
  protected readonly i = this.b.i;
  private readonly decider = inject(Decide);
  protected readonly egp = fmtEgp;
  protected readonly tone = PAY_TONE;
  private readonly regulars = query(() => ['fin-regulars'], () => api.finance.regulars());
  protected readonly dueRegulars = computed(() => (this.regulars.data() ?? []).filter((r) => r.due).length);
  private readonly asked = inject(ActivatedRoute).snapshot.queryParamMap;
  protected readonly q = signal('');
  protected readonly status = signal<PaymentStatus | ''>(PAYMENT_STATUSES.find((s) => s === this.asked.get('status')) ?? '');
  private readonly qd = debounced(this.q);
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly list = pagedQuery(
    () => ['fin-payments', this.status(), this.qd()],
    (_k, cursor) => api.finance.payments({ status: this.status() || undefined, q: this.qd() || undefined, cursor }),
  );
  protected readonly statuses: SelectOption[] = [
    { value: '', label: `${this.i.t('common.status')}: ${this.i.t('fin.all')}` },
    ...PAYMENT_STATUSES.map((s) => ({ value: s, label: this.i.t('fin.payStatus.' + s) })),
  ];
  protected readonly canApprove = computed(() => !!this.b.approver.data()?.canApprove);
  protected readonly picked = signal<ReadonlySet<string>>(new Set());
  protected readonly waiting = computed(() => (this.list.data() ?? []).filter((p) => p.status === 'PENDING'));
  protected readonly chosen = computed(() => this.waiting().filter((p) => this.picked().has(p.id)));
  protected readonly chosenTotal = computed(() => this.chosen().reduce((n, p) => n + p.amount, 0));
  protected readonly all = computed(() => this.chosen().length === this.waiting().length);

  constructor() {
    // The approver's work is what waits, so the list opens on it.
    let opened = false;
    effect(() => {
      if (opened || !this.canApprove()) return;
      opened = true;
      untracked(() => this.status.set('PENDING'));
    });
  }

  protected toggle(id: string) {
    this.picked.update((s) => {
      const n = new Set(s);
      if (!n.delete(id)) n.add(id);
      return n;
    });
  }
  protected toggleAll() {
    this.picked.set(new Set(this.all() ? [] : this.waiting().map((p) => p.id)));
  }
  protected async decide(decision: 'APPROVED' | 'REJECTED') {
    const items: PaymentItem[] = this.chosen();
    this.busy.set(true);
    this.error.set('');
    try {
      if (await this.decider.ask(this.b, items, decision)) this.picked.set(new Set());
    } catch (e) {
      this.error.set(this.b.error(e));
      await this.list.reload();
    } finally {
      this.busy.set(false);
    }
  }
}

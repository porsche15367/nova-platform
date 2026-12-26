import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { fmtEgp, fmtPercent } from '@nova/shared';
import { api, query } from '../../core/api';
import { Session } from '../../core/session';
import { Icon } from '../../ui/icons';
import { Empty, Notice, Stat } from '../../ui/ui';
import { Books } from './books';
import { PAY_TONE } from './decide';
import { shareLine } from './pay-team';

/** One person of the sales team: their shares not fully paid, and the payments they got. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, Empty, Icon, Notice, Stat],
  host: { class: 'contents' },
  template: `
    <div class="flex flex-wrap items-center gap-3">
      <a routerLink="/accounting/commissions/pay-team" class="grid h-11 w-11 place-items-center rounded-lg text-ink hover:bg-sunken" [attr.aria-label]="i.t('common.back')"><nv-icon name="arrow-left" /></a>
      @if (person(); as p) {
        <h2 class="m-0 min-w-0 flex-1 text-xl font-semibold"><bdi>{{ p.name }}</bdi></h2>
        @if (b.canWrite() && p.payable && !bySalary(p.id)) {
          <a class="btn btn-primary" routerLink="/accounting/payments/new" [queryParams]="{ team: p.id }">{{ i.t('fin.com.pay.pay') }}</a>
        }
      }
    </div>
    @if (q.error() && !person()) {
      <nv-notice tone="error">{{ b.error(q.error()) }}</nv-notice>
    } @else if (person(); as p) {
      <section class="grid grid-cols-2 gap-4 max-sm:grid-cols-1">
        <nv-stat [label]="i.t('fin.com.pay.payable')" [value]="egp(p.payable)" />
        <nv-stat [label]="i.t('fin.com.pay.owed')" [value]="egp(p.owed)" />
      </section>
      <section class="panel overflow-hidden">
        <h3 class="m-0 border-b border-line px-5 py-3 text-base font-semibold">{{ i.t('fin.com.pay.shares') }}</h3>
        <ul class="m-0 list-none p-0">
          @for (s of p.shares; track s.id) {
            <li class="flex flex-wrap items-start gap-x-6 gap-y-1 border-b border-line px-5 py-3 last:border-b-0">
              <span class="min-w-0 flex-[1_1_240px]">
                <a class="link" [routerLink]="['/accounting/commissions/deals', s.dealId]"><bdi>{{ s.unit }}</bdi></a> · <bdi>{{ s.clientName }}</bdi>
                <span class="block text-[13px] text-ink-muted">{{ line(s) }}@if (s.developer) { · <bdi>{{ s.developer }}</bdi> }</span>
                @if (s.usual !== null) {
                  <span class="block text-[13px] font-medium text-clock-ink">{{ i.t('fin.com.pay.unusualBy', { p: pct(s.percent), usual: pct(s.usual) }) }}</span>
                }
              </span>
              <span class="flex flex-col items-end gap-1 max-sm:items-start">
                <b class="tabular"><bdi dir="ltr">{{ egp(s.amount) }}</bdi></b>
                @if (s.paid) {
                  <span class="tabular text-[13px] text-ink-muted">{{ i.t('fin.com.pay.paidOf', { paid: egp(s.paid), total: egp(s.amount) }) }}</span>
                }
                @if (s.waiting) {
                  <span class="tabular text-[13px] text-ink-muted">{{ i.t('fin.com.pay.waiting', { amount: egp(s.waiting) }) }}</span>
                }
                @if (s.payable) {
                  <span class="tabular text-[13px] font-medium">{{ i.t('fin.com.pay.payable') }}: <bdi dir="ltr">{{ egp(s.payable) }}</bdi></span>
                } @else if (!s.waiting) {
                  <span class="chip">{{ i.t('fin.com.pay.nothingYet') }}</span>
                }
              </span>
            </li>
          } @empty {
            <li><nv-empty>{{ i.t('fin.com.pay.noShares') }}</nv-empty></li>
          }
        </ul>
      </section>
      <section class="panel overflow-hidden">
        <h3 class="m-0 border-b border-line px-5 py-3 text-base font-semibold">{{ i.t('fin.com.pay.payments', { name: p.name }) }}</h3>
        <ul class="m-0 list-none p-0">
          @for (x of p.payments; track x.id) {
            <li class="flex flex-wrap items-center gap-x-6 gap-y-1 border-b border-line px-5 py-3 last:border-b-0">
              <span class="min-w-0 flex-[1_1_200px]"><a class="link" [routerLink]="['/accounting/payments', x.id]">{{ i.t('fin.paymentN', { n: x.number }) }}</a>
                @if (x.paidOn) {
                  <span class="block text-[13px] text-ink-muted">{{ b.day(x.paidOn) }}</span>
                }
              </span>
              <span class="chip" [class]="tone[x.status]">{{ i.t('fin.payStatus.' + x.status) }}</span>
              <b class="tabular min-w-24 text-end"><bdi dir="ltr">{{ egp(x.amount) }}</bdi></b>
            </li>
          } @empty {
            <li><nv-empty>{{ i.t('fin.com.pay.noPayments') }}</nv-empty></li>
          }
        </ul>
      </section>
    } @else {
      <nv-empty>{{ i.t('common.loading') }}</nv-empty>
    }
  `,
})
export class TeamOwedOnePage {
  protected readonly b = inject(Books);
  protected readonly i = this.b.i;
  protected readonly egp = fmtEgp;
  protected readonly pct = fmtPercent;
  protected readonly tone = PAY_TONE;
  private readonly id = toSignal(inject(ActivatedRoute).paramMap.pipe(map((p) => p.get('id')!)), { requireSync: true });
  protected readonly q = query(() => ['fin-team-one', this.id()], () => api.finance.teamOwedTo(this.id()));
  protected readonly person = computed(() => (this.q.data()?.id === this.id() ? this.q.data()! : null));
  private readonly s = inject(Session);
  private readonly approvals = query(() => (this.s.modules().has('hr') ? ['commission-approvals'] : null), () => api.hr.commission());
  /** Paid with their salary, once the CEO approves it. */
  protected readonly bySalary = (id: string) => !!this.approvals.data()?.waiting.some((x) => x.person.id === id);
  protected line = (s: Parameters<typeof shareLine>[1]) => shareLine(this.b, s);
}

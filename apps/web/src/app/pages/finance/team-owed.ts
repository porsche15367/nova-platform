import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { fmtEgp } from '@nova/shared';
import { api, query } from '../../core/api';
import { Session } from '../../core/session';
import { Icon } from '../../ui/icons';
import { Empty, Notice, Stat } from '../../ui/ui';
import { CommissionApprovalPanel } from './commission-approval';
import { Books } from './books';

/** What each person of the sales team is owed, and who can be paid now. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, CommissionApprovalPanel, Empty, Icon, Notice, Stat],
  host: { class: 'contents' },
  template: `
    <div class="flex flex-wrap items-center gap-3">
      <a routerLink="/accounting/commissions" class="grid h-11 w-11 place-items-center rounded-lg text-ink hover:bg-sunken" [attr.aria-label]="i.t('common.back')"><nv-icon name="arrow-left" /></a>
      <h2 class="m-0 text-xl font-semibold">{{ i.t('fin.com.pay.title') }}</h2>
    </div>
    <p class="m-0 text-ink-muted">{{ i.t('fin.com.pay.hint') }}</p>
    @if (q.error() && !q.data()) {
      <nv-notice tone="error">{{ b.error(q.error()) }}</nv-notice>
    } @else if (q.data(); as d) {
      <section class="grid grid-cols-2 gap-4 max-sm:grid-cols-1">
        <nv-stat [label]="i.t('fin.com.pay.payable')" [value]="egp(totals().payable)" />
        <nv-stat [label]="i.t('fin.com.pay.owed')" [value]="egp(totals().owed)" />
      </section>
      @if (d.extra) {
        <nv-notice tone="warn">{{ i.t(d.extra > 0 ? 'fin.com.pay.extra' : 'fin.com.pay.short', { amount: egp(size(d.extra)) }) }}</nv-notice>
      }
      <nv-commission-approval />
      <section class="panel overflow-hidden">
        <ul class="m-0 list-none p-0">
          @for (p of d.people; track p.id) {
            <li class="flex flex-wrap items-center gap-x-6 gap-y-2 border-b border-line px-5 py-3 last:border-b-0">
              <span class="min-w-0 flex-[1_1_220px]">
                <a class="link font-semibold" [routerLink]="['/accounting/commissions/pay-team', p.id]"><bdi>{{ p.name }}</bdi></a>
                <span class="tabular block text-[13px] text-ink-muted">{{ i.t('fin.com.pay.owed') }}: <bdi dir="ltr">{{ egp(p.owed) }}</bdi></span>
                @if (p.waiting) {
                  <span class="tabular block text-[13px] text-ink-muted">{{ i.t('fin.com.pay.waiting', { amount: egp(p.waiting) }) }}</span>
                }
              </span>
              @if (p.payable) {
                <span class="text-end max-sm:text-start"><span class="block text-[13px] text-ink-muted">{{ i.t('fin.com.pay.payable') }}</span><b class="tabular"><bdi dir="ltr">{{ egp(p.payable) }}</bdi></b></span>
                @if (b.canWrite() && !bySalary(p.id)) {
                  <a class="btn btn-sm btn-primary" routerLink="/accounting/payments/new" [queryParams]="{ team: p.id }">{{ i.t('fin.com.pay.pay') }}</a>
                }
              } @else if (!p.waiting) {
                <span class="chip">{{ i.t('fin.com.pay.nothingYet') }}</span>
              }
            </li>
          } @empty {
            <li><nv-empty>{{ i.t('fin.com.pay.nobody') }}</nv-empty></li>
          }
        </ul>
      </section>
    } @else {
      <nv-empty>{{ i.t('common.loading') }}</nv-empty>
    }
  `,
})
export class TeamOwedPage {
  private readonly s = inject(Session);
  protected readonly b = inject(Books);
  protected readonly i = this.b.i;
  /** Once payroll is on, the commission of everyone with an employee file is paid with the salaries. */
  private readonly approvals = query(() => (this.s.modules().has('hr') ? ['commission-approvals'] : null), () => api.hr.commission());
  protected readonly bySalary = (id: string) => !!this.approvals.data()?.waiting.some((x) => x.person.id === id);
  protected readonly egp = fmtEgp;
  protected readonly size = Math.abs;
  protected readonly q = query(() => ['fin-team-owed'], () => api.finance.teamOwed());
  protected readonly totals = computed(() => (this.q.data()?.people ?? []).reduce((n, p) => ({ owed: n.owed + p.owed, payable: n.payable + p.payable }), { owed: 0, payable: 0 }));
}

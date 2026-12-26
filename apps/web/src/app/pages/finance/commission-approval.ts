import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { fmtEgp, fmtPercent, type CommissionApproval, type CommissionApprovals, type CommissionToApprove } from '@nova/shared';
import { api, query, QueryRegistry } from '../../core/api';
import { hrMessage } from '../../core/hr';
import { Session } from '../../core/session';
import { Flash } from '../../ui/flash';
import { Empty, Notice, PanelTitle } from '../../ui/ui';
import { Books } from './books';

/** The team's commission that the developer has paid for: the CEO approves it, and it goes into the next month's salary. */
@Component({
  selector: 'nv-commission-approval',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, Empty, Notice, PanelTitle],
  host: { class: 'flex flex-col gap-6 empty:hidden' },
  template: `
    @if (q.data(); as d) {
      @if (d.on) {
        <section class="panel">
          <nv-panel-title>{{ i.t('hr.payroll.approval') }}
            @if (d.canApprove && others().length > 1) {
              <button aside type="button" class="btn btn-primary btn-sm" [disabled]="busy()" (click)="approve(others())">{{ i.t('hr.payroll.approveAll') }}</button>
            }
          </nv-panel-title>
          <p class="m-0 px-5 pt-4 text-[13px] text-ink-muted">{{ i.t(d.canApprove ? 'hr.payroll.approvalHint' : 'hr.payroll.approvalRead') }}</p>
          @if (error()) {
            <nv-notice tone="error" class="m-4">{{ error() }}</nv-notice>
          }
          <ul class="m-0 list-none p-0">
            @for (x of d.waiting; track x.id) {
              <li class="flex flex-wrap items-center gap-x-6 gap-y-2 border-b border-line px-5 py-3 last:border-b-0">
                <span class="min-w-0 flex-[1_1_240px]">
                  <span class="font-semibold"><bdi>{{ x.person.name }}</bdi></span>
                  <span class="block text-[13px] text-ink-muted"><a class="link" [routerLink]="['/accounting/commissions/deals', x.dealId]"><bdi>{{ x.unit }}</bdi></a> · <bdi>{{ x.clientName }}</bdi> · {{ i.t('hr.payroll.ofShare', { percent: percent(x.percent) }) }}</span>
                </span>
                <b class="tabular"><bdi dir="ltr">{{ egp(x.payable) }}</bdi></b>
                @if (d.canApprove && x.person.id !== me()) {
                  <button type="button" class="btn btn-secondary btn-sm" [disabled]="busy()" [attr.aria-label]="i.t('hr.payroll.approveOne') + ' ' + x.person.name + ' ' + x.unit" (click)="approve([x])">{{ i.t('hr.payroll.approveOne') }}</button>
                }
              </li>
            } @empty {
              <li><nv-empty>{{ i.t('hr.payroll.nothingToApprove') }}</nv-empty></li>
            }
          </ul>
        </section>
        @if (d.approved.length) {
          <section class="panel">
            <nv-panel-title>{{ i.t('hr.payroll.approvedList') }}</nv-panel-title>
            <ul class="m-0 list-none p-0">
              @for (x of d.approved; track x.id) {
                <li class="flex flex-wrap items-center gap-x-6 gap-y-1 border-b border-line px-5 py-3 last:border-b-0">
                  <span class="min-w-0 flex-[1_1_240px]"><span class="font-semibold"><bdi>{{ x.person.name }}</bdi></span> · <bdi>{{ x.unit }}</bdi><span class="block text-[13px] text-ink-muted">{{ i.t('hr.payroll.withSalary', { month: b.month(x.month) }) }}</span></span>
                  <b class="tabular"><bdi dir="ltr">{{ egp(x.amount) }}</bdi></b>
                  @if (d.canApprove) {
                    <button type="button" class="link text-[13px]" [disabled]="busy()" (click)="withdraw(x)">{{ i.t('hr.payroll.withdraw') }}</button>
                  }
                </li>
              }
            </ul>
          </section>
        }
      }
    }
  `,
})
export class CommissionApprovalPanel {
  protected readonly b = inject(Books);
  protected readonly i = this.b.i;
  private readonly s = inject(Session);
  private readonly flash = inject(Flash);
  private readonly registry = inject(QueryRegistry);
  protected readonly q = query(() => (this.s.modules().has('hr') ? ['commission-approvals'] : null), () => api.hr.commission());
  protected readonly me = computed(() => this.s.me()?.id);
  protected readonly others = computed(() => (this.q.data()?.waiting ?? []).filter((x) => x.person.id !== this.me()));
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly egp = fmtEgp;
  protected readonly percent = fmtPercent;

  private async run(fn: () => Promise<CommissionApprovals>, ok: string) {
    this.busy.set(true);
    this.error.set('');
    try {
      this.q.set(await fn());
      this.flash.show(this.i.t(ok));
      this.registry.invalidate('fin-team-owed', 'fin-team-one', 'payroll', 'my-pay');
    } catch (e) {
      this.error.set(hrMessage(this.i, e));
      void this.q.reload();
    } finally {
      this.busy.set(false);
    }
  }
  protected approve(list: CommissionToApprove[]) {
    return this.run(() => api.hr.approveCommission(list.map((x) => ({ entryId: x.entryId, userId: x.person.id, amount: x.payable }))), 'hr.payroll.approvedCom');
  }
  protected withdraw(x: CommissionApproval) {
    return this.run(() => api.hr.withdrawCommission(x.id), 'hr.payroll.withdrawn');
  }
}

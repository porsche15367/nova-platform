import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { ADVANCE_MONTHS_MAX, fmtEgp, type AdvanceItem } from '@nova/shared';
import { api, query, QueryRegistry } from '../../core/api';
import { hrMessage } from '../../core/hr';
import { I18n } from '../../core/i18n';
import { advanceStatus } from '../../core/payroll';
import { Session } from '../../core/session';
import { Confirm } from '../../ui/confirm';
import { Flash } from '../../ui/flash';
import { Select, type SelectOption } from '../../ui/select';
import { Empty, Notice, PanelTitle } from '../../ui/ui';

/** Advances to answer, to pay, and still being paid back. */
@Component({
  selector: 'nv-advances-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, RouterLink, Empty, Notice, PanelTitle, Select],
  host: { class: 'panel block' },
  template: `
    <nv-panel-title>{{ i.t('hr.payroll.advances') }}</nv-panel-title>
    @if (error()) {
      <nv-notice tone="error" class="m-4">{{ error() }}</nv-notice>
    }
    <ul class="m-0 list-none p-0">
      @for (a of q.data() ?? []; track a.id) {
        <li class="flex flex-wrap items-start gap-x-6 gap-y-3 border-b border-line px-5 py-4 last:border-b-0">
          <div class="min-w-0 flex-[2_1_260px]">
            <div class="flex flex-wrap items-center gap-x-3 gap-y-1"><span class="font-semibold"><bdi>{{ a.name }}</bdi></span><span class="chip" [class]="status(a).chip">{{ status(a).text }}</span></div>
            <div class="tabular"><bdi dir="ltr">EGP {{ egp(a.amount) }}</bdi> · {{ i.t('hr.payroll.over', { n: a.months }) }}</div>
            <div class="text-[13px] text-ink-muted"><bdi>{{ a.reason }}</bdi></div>
            @if (a.left) {
              <div class="text-[13px] text-ink-muted">{{ i.t('hr.payroll.left', { amount: egp(a.left) }) }}</div>
            }
            @if (a.payment; as p) {
              <a class="link text-[13px]" [routerLink]="['/accounting/payments', p.id]" [class.hidden]="!s.has('CEO', 'FINANCE')">{{ i.t('hr.payroll.payment', { n: p.number }) }}</a>
            }
          </div>
          @if (a.status === 'ASKED' && s.has('CEO', 'HR')) {
            <div class="flex flex-wrap items-end gap-2 max-sm:w-full">
              <label class="field w-40">{{ i.t('hr.payroll.months') }}<input class="input" type="number" min="1" [max]="max" [ngModel]="months()[a.id] ?? a.months" (ngModelChange)="setMonths(a.id, $event)" /></label>
              <button type="button" class="btn btn-primary btn-sm" [disabled]="busy()" (click)="decide(a, true)">{{ i.t('hr.payroll.agree') }}</button>
              <button type="button" class="btn btn-secondary btn-sm" [disabled]="busy()" (click)="decide(a, false)">{{ i.t('hr.payroll.refuse') }}</button>
              <span class="w-full text-[13px] text-ink-muted">{{ i.t('hr.payroll.perMonth', { amount: egp(part(a)) }) }} {{ i.t('hr.payroll.law10') }}</span>
            </div>
          } @else if (a.status === 'AGREED' && !a.payment) {
            <div class="flex flex-wrap items-end gap-2 max-sm:w-full">
              @if (s.has('FINANCE')) {
                <label class="field w-56 max-sm:w-full">{{ i.t('hr.payroll.payFrom') }}<nv-select [options]="accounts()" [ariaLabel]="i.t('hr.payroll.payFrom')" [placeholder]="i.t('admin.choose')" [value]="from()" (valueChange)="from.set($event)" /></label>
                <button type="button" class="btn btn-primary btn-sm" [disabled]="busy() || !from()" (click)="pay(a)">{{ i.t('hr.payroll.pay') }}</button>
              }
              @if (s.has('CEO', 'HR')) {
                <button type="button" class="btn btn-ghost btn-sm" [disabled]="busy()" (click)="drop(a)">{{ i.t('hr.payroll.drop') }}</button>
              }
            </div>
          }
        </li>
      } @empty {
        <li><nv-empty>{{ i.t(q.loading() ? 'common.loading' : 'hr.payroll.noAdvances') }}</nv-empty></li>
      }
    </ul>
  `,
})
export class AdvancesPanel {
  protected readonly i = inject(I18n);
  protected readonly s = inject(Session);
  private readonly confirm = inject(Confirm);
  private readonly flash = inject(Flash);
  private readonly registry = inject(QueryRegistry);
  protected readonly max = ADVANCE_MONTHS_MAX;
  protected readonly q = query(() => ['advances'], () => api.hr.advances());
  private readonly setup = query(() => ['payroll-setup'], () => api.hr.payrollSetup());
  protected readonly accounts = computed<SelectOption[]>(() => (this.setup.data()?.accounts ?? []).map((a) => ({ value: a.id, label: this.i.locale === 'ar' ? a.nameAr : a.nameEn })));
  protected readonly from = signal('');
  protected readonly months = signal<Record<string, number>>({});
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly egp = fmtEgp;
  protected readonly status = (a: AdvanceItem) => advanceStatus(this.i, a);
  private readonly over = (a: AdvanceItem) => Math.min(this.max, Math.max(1, Math.round(Number(this.months()[a.id] ?? a.months)) || 1));
  protected readonly part = (a: AdvanceItem) => Math.ceil(a.amount / this.over(a));

  protected setMonths(id: string, n: number) {
    this.months.update((m) => ({ ...m, [id]: n }));
  }
  private async run(fn: () => Promise<unknown>, ok: string) {
    this.busy.set(true);
    this.error.set('');
    try {
      await fn();
      this.flash.show(this.i.t(ok));
    } catch (e) {
      this.error.set(hrMessage(this.i, e));
    } finally {
      this.busy.set(false);
      this.registry.invalidate('advances', 'my-pay', 'pay-of', 'fin-payments', 'payroll');
    }
  }
  protected async decide(a: AdvanceItem, approve: boolean) {
    const note = approve ? undefined : await this.confirm.askReason({ title: this.i.t('hr.payroll.refuseTitle'), reasonLabel: this.i.t('hr.payroll.refuseWhy'), confirm: this.i.t('hr.payroll.refuse') });
    if (note === null) return;
    await this.run(() => api.hr.decideAdvance(a.id, { approve, note, months: this.over(a) }), 'hr.payroll.answered');
  }
  protected pay(a: AdvanceItem) {
    return this.run(() => api.hr.payAdvance(a.id, { moneyAccountId: this.from(), memo: this.i.t('hr.payroll.memo', { name: a.name }) }), 'hr.payroll.payMade');
  }
  protected drop(a: AdvanceItem) {
    return this.run(() => api.hr.dropAdvance(a.id), 'hr.payroll.cancelled');
  }
}

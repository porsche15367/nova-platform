import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ADVANCE_MONTHS_MAX, fmtEgp, fmtMonth, parseEgp, type AdvanceItem, type Payslip } from '@nova/shared';
import { api, query, QueryRegistry } from '../../core/api';
import { dayOf, hrMessage } from '../../core/hr';
import { I18n } from '../../core/i18n';
import { advanceStatus } from '../../core/payroll';
import { Flash } from '../../ui/flash';
import { Empty, Notice, PanelTitle } from '../../ui/ui';
import { PayslipLines } from './payslip';

/** Payslips, commission on its way and advances. An employee sees their own and asks for an advance; HR sees anyone's. */
@Component({
  selector: 'nv-pay-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, Empty, Notice, PanelTitle, PayslipLines],
  host: { class: 'flex flex-col gap-6 empty:hidden' },
  template: `
    @if (q.data(); as p) {
      @if (p.on) {
        <section class="panel">
          <nv-panel-title>{{ i.t(employeeId() ? 'hr.payroll.slipsOf' : 'hr.payroll.slips') }}</nv-panel-title>
          <ul class="m-0 max-h-[640px] list-none overflow-y-auto p-0">
            @for (s of p.slips; track s.id) {
              <li class="border-b border-line last:border-b-0">
                <button type="button" class="flex w-full cursor-pointer items-center gap-4 border-0 bg-transparent px-5 py-3 text-start text-ink hover:bg-sunken" [attr.aria-expanded]="open() === s.id" (click)="open.set(open() === s.id ? '' : s.id!)">
                  <span class="min-w-0 flex-1"><span class="block font-semibold">{{ month(s.month) }}</span><span class="block text-[13px] text-ink-muted">{{ s.paidOn ? i.t('hr.payroll.paidOn', { day: day(s.paidOn) }) : i.t('hr.payroll.notPaid') }}</span></span>
                  <b class="tabular"><bdi dir="ltr">{{ egp(s.net) }}</bdi></b>
                </button>
                @if (open() === s.id) {
                  <div class="nv-print px-5 pb-4" animate.enter="nv-enter">
                    <div class="hidden print:block">
                      <h1 class="text-xl font-semibold">{{ i.t('hr.payroll.slipOf', { month: month(s.month) }) }}</h1>
                      <p><bdi>{{ s.name }}</bdi>@if (s.jobTitle) { · <bdi>{{ s.jobTitle }}</bdi>} · {{ i.t('hr.number', { n: s.number }) }}</p>
                    </div>
                    <nv-payslip-lines [slip]="s" />
                    <div class="mt-2 flex flex-wrap items-center gap-4 text-[13px] text-ink-muted">
                      <span class="flex-1">{{ how(s) }}</span>
                      <button type="button" class="link print:hidden" (click)="print()">{{ i.t('hr.payroll.print') }}</button>
                    </div>
                  </div>
                }
              </li>
            } @empty {
              <li><nv-empty>{{ i.t('hr.payroll.noSlips') }}</nv-empty></li>
            }
          </ul>
        </section>
        @if (p.commission.items.length) {
          <section class="panel">
            <nv-panel-title>{{ i.t('hr.payroll.way') }}</nv-panel-title>
            <ul class="m-0 max-h-[320px] list-none overflow-y-auto p-0">
              @for (c of p.commission.items; track $index) {
                <li class="flex items-baseline gap-4 border-b border-line px-5 py-3 last:border-b-0">
                  <span class="min-w-0 flex-1"><span class="font-semibold"><bdi>{{ c.unit }}</bdi></span> · <bdi>{{ c.clientName }}</bdi><span class="block text-[13px]" [class]="c.state === 'NEXT' ? 'text-positive' : 'text-ink-muted'">{{ i.t('hr.payroll.state.' + c.state, { month: c.month ? month(c.month) : '' }) }}</span></span>
                  <b class="tabular"><bdi dir="ltr">{{ egp(c.amount) }}</bdi></b>
                </li>
              }
            </ul>
          </section>
        }
        @if (!employeeId() || p.advances.length) {
          <section class="panel">
            <nv-panel-title>{{ i.t('hr.payroll.advances') }}
              @if (!employeeId() && !asking() && !waiting()) {
                <button aside type="button" class="btn btn-secondary btn-sm" (click)="asking.set(true)">{{ i.t('hr.payroll.askAdvance') }}</button>
              }
            </nv-panel-title>
            @if (asking()) {
              <form class="flex flex-col gap-3 border-b border-line px-5 py-4" animate.enter="nv-enter" (ngSubmit)="ask()">
                <div class="flex flex-wrap gap-3">
                  <label class="field flex-[1_1_150px]">{{ i.t('hr.payroll.amount') }}<input class="input" name="amount" dir="ltr" inputmode="decimal" [(ngModel)]="amount" /></label>
                  <label class="field flex-[1_1_150px]">{{ i.t('hr.payroll.months') }}<input class="input" name="months" type="number" min="1" [max]="max" [(ngModel)]="months" /></label>
                </div>
                <label class="field">{{ i.t('hr.payroll.reason') }}<input class="input" name="reason" maxlength="300" dir="auto" [(ngModel)]="reason" /></label>
                @if (part(); as n) {
                  <p class="m-0 text-[13px] text-ink-muted">{{ i.t('hr.payroll.perMonth', { amount: egp(n) }) }}</p>
                }
                <div class="flex gap-2">
                  <button type="submit" class="btn btn-primary btn-sm" [disabled]="busy() || !part() || reason().trim().length < 2">{{ i.t('hr.payroll.askSend') }}</button>
                  <button type="button" class="btn btn-ghost btn-sm" (click)="asking.set(false)">{{ i.t('common.cancel') }}</button>
                </div>
              </form>
            }
            @if (error()) {
              <nv-notice tone="error" class="m-4">{{ error() }}</nv-notice>
            }
            <ul class="m-0 max-h-[320px] list-none overflow-y-auto p-0">
              @for (a of p.advances; track a.id) {
                <li class="flex flex-col gap-1 border-b border-line px-5 py-3 last:border-b-0">
                  <div class="flex flex-wrap items-center gap-x-3 gap-y-1"><b class="tabular"><bdi dir="ltr">{{ egp(a.amount) }}</bdi></b><span class="chip" [class]="status(a).chip">{{ status(a).text }}</span></div>
                  <div class="text-[13px] text-ink-muted">{{ i.t('hr.payroll.over', { n: a.months }) }} · <bdi>{{ a.reason }}</bdi></div>
                  @if (a.left) {
                    <div class="text-[13px]">{{ i.t('hr.payroll.left', { amount: egp(a.left) }) }}</div>
                  }
                  @if (a.note) {
                    <div class="text-[13px] text-ink-muted">@if (a.decidedBy) {<bdi>{{ a.decidedBy.name }}</bdi>: }<bdi>{{ a.note }}</bdi></div>
                  }
                  @if (a.status === 'ASKED' && !employeeId()) {
                    <button type="button" class="link self-start text-[13px]" [disabled]="busy()" (click)="cancel(a)">{{ i.t('hr.payroll.cancel') }}</button>
                  }
                </li>
              } @empty {
                <li><nv-empty>{{ i.t('hr.payroll.noAdvances') }}</nv-empty></li>
              }
            </ul>
          </section>
        }
      }
    } @else if (q.error()) {
      <nv-notice tone="error">{{ message(q.error()) }}</nv-notice>
    }
  `,
})
export class PayPanel {
  protected readonly i = inject(I18n);
  private readonly flash = inject(Flash);
  private readonly registry = inject(QueryRegistry);
  readonly employeeId = input<string>();
  protected readonly q = query(() => (this.employeeId() ? ['pay-of', this.employeeId()!] : ['my-pay']), () => (this.employeeId() ? api.hr.payOf(this.employeeId()!) : api.hr.myPay()));
  protected readonly max = ADVANCE_MONTHS_MAX;
  protected readonly open = signal('');
  protected readonly asking = signal(false);
  protected readonly amount = signal('');
  protected readonly months = signal(1);
  protected readonly reason = signal('');
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly waiting = computed(() => !!this.q.data()?.advances.some((a) => a.status === 'ASKED'));
  protected readonly part = computed(() => {
    const [amount, n] = [parseEgp(this.amount()), Number(this.months())];
    return amount && n >= 1 && n <= this.max && Number.isInteger(n) ? Math.ceil(amount / n) : 0;
  });
  protected readonly egp = fmtEgp;
  protected readonly month = (m: string) => fmtMonth(m, this.i.locale);
  protected readonly day = (d: string) => dayOf(this.i, d);
  protected readonly status = (a: AdvanceItem) => advanceStatus(this.i, a);
  protected readonly message = (e: unknown) => hrMessage(this.i, e);
  protected readonly how = (s: Payslip) => (s.method === 'BANK' ? this.i.t('hr.payroll.byBank', { account: `${s.bankName ?? ''} ${s.bankAccount ?? ''}`.trim() }) : this.i.t('hr.payroll.byCash'));

  protected print() {
    window.print();
  }
  private async run(fn: () => Promise<unknown>, ok: string) {
    this.busy.set(true);
    this.error.set('');
    try {
      await fn();
      this.asking.set(false);
      this.amount.set('');
      this.reason.set('');
      this.flash.show(this.i.t(ok));
    } catch (e) {
      this.error.set(this.message(e));
    } finally {
      this.busy.set(false);
      this.registry.invalidate('my-pay', 'advances');
    }
  }
  protected ask() {
    const amount = parseEgp(this.amount());
    if (!amount) return this.error.set(this.i.t('hr.err.amount'));
    return this.run(() => api.hr.askAdvance({ amount, months: Number(this.months()), reason: this.reason().trim() }), 'hr.payroll.asked');
  }
  protected cancel(a: AdvanceItem) {
    return this.run(() => api.hr.cancelAdvance(a.id), 'hr.payroll.cancelled');
  }
}

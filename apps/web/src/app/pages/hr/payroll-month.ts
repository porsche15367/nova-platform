import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { EXTRA_KINDS, fmtEgp, fmtMonth, parseEgp, type ExtraKind, type PayLine, type Payroll, type PayrollRow } from '@nova/shared';
import { api, query, QueryRegistry } from '../../core/api';
import { dayOf, hrMessage } from '../../core/hr';
import { I18n } from '../../core/i18n';
import { bankCsv, payrollStatus } from '../../core/payroll';
import { Session } from '../../core/session';
import { Confirm } from '../../ui/confirm';
import { Flash } from '../../ui/flash';
import { Icon } from '../../ui/icons';
import { Select, type SelectOption } from '../../ui/select';
import { Empty, Notice, PanelTitle, Stat } from '../../ui/ui';
import { PayslipLines } from './payslip';

/** One month of salaries: everyone's pay with what it is made of, and the step that comes next. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, RouterLink, Empty, Icon, Notice, PanelTitle, PayslipLines, Select, Stat],
  host: { class: 'contents' },
  template: `
    <div class="flex flex-wrap items-center gap-3">
      <a routerLink="/payroll" class="grid h-11 w-11 place-items-center rounded-lg text-ink hover:bg-sunken" [attr.aria-label]="i.t('common.back')"><nv-icon name="arrow-left" /></a>
      <h1 class="m-0 text-2xl leading-8 font-semibold">{{ name() }}</h1>
      @if (q.data(); as p) {
        <span class="chip" [class]="status(p).chip">{{ status(p).text }}</span>
        <span class="flex-1"></span>
        @if (p.status === 'DRAFT' && prepares() && !p.canDecide && p.rows.length) {
          <button type="button" class="btn btn-primary" [disabled]="busy()" (click)="send(p)">{{ i.t('hr.payroll.send') }}</button>
        }
        @if (p.status === 'PENDING' && p.canDecide) {
          <button type="button" class="btn btn-primary" [disabled]="busy()" (click)="approve(p)">{{ i.t('hr.payroll.approve') }}</button>
          <button type="button" class="btn btn-secondary" [disabled]="busy()" (click)="reject(p)">{{ i.t('hr.payroll.reject') }}</button>
        }
        @if (canTakeBack(p)) {
          <button type="button" class="btn btn-ghost" [disabled]="busy()" (click)="takeBack(p)">{{ i.t('hr.payroll.takeBack') }}</button>
        }
      }
    </div>
    @if (error()) {
      <nv-notice tone="error">{{ error() }}</nv-notice>
    }
    @if (q.data(); as p) {
      @if (p.note) {
        <nv-notice tone="warn">{{ i.t('hr.payroll.sentBack', { name: p.decidedBy?.name ?? '', note: p.note }) }}</nv-notice>
      }
      @if (p.status === 'DRAFT' && p.canDecide) {
        <nv-notice tone="info">{{ i.t('hr.payroll.approverSends') }}</nv-notice>
      }
      <section class="grid grid-cols-4 gap-4 max-lg:grid-cols-2 max-sm:grid-cols-1">
        <nv-stat [label]="i.t('hr.payroll.net')" [value]="egp(p.totals.net)" [hint]="i.t('hr.payroll.people', { n: p.totals.people })" />
        <nv-stat [label]="i.t('hr.payroll.gross')" [value]="egp(p.totals.gross)" [hint]="p.totals.commission ? i.t('hr.payroll.commission') + ': ' + egp(p.totals.commission) : ''" />
        <nv-stat [label]="i.t('hr.payroll.off')" [value]="egp(p.totals.tax + p.totals.fund + p.totals.insurance)" [hint]="p.totals.companyInsurance ? i.t('hr.payroll.company') + ': ' + egp(p.totals.companyInsurance) : ''" />
        <nv-stat [label]="i.t('hr.payroll.bank')" [value]="egp(p.totals.bank)" [hint]="i.t('hr.payroll.cash') + ': ' + egp(p.totals.cash)" />
      </section>
      <div class="flex flex-col gap-1 text-[13px] text-ink-muted">
        <span>{{ p.through >= p.from ? i.t('hr.payroll.days', { from: day(p.from), to: day(p.through) }) : i.t('hr.payroll.noDays', { from: day(p.from) }) }}</span>
        @if (p.status !== 'APPROVED') {
          @if (p.commissionWaiting) {
            <span>{{ i.t('hr.payroll.waitingCommission', { amount: egp(p.commissionWaiting) }) }} @if (s.has('CEO', 'GM', 'FINANCE')) {<a class="link" routerLink="/accounting/commissions/pay-team">{{ i.t('hr.payroll.seeCommission') }}</a>}</span>
          }
          @if (p.commissionNext) {
            <span>{{ i.t('hr.payroll.nextCommission', { amount: egp(p.commissionNext) }) }}</span>
          }
        }
        @if (p.preparedBy && p.sentAt) {
          <span>{{ i.t('hr.payroll.by', { name: p.preparedBy.name, at: i.dt(p.sentAt) }) }}</span>
        }
        @if (p.status === 'APPROVED' && p.decidedBy) {
          <span>{{ i.t('hr.payroll.decided', { name: p.decidedBy.name, at: i.dt(p.decidedAt) }) }}</span>
        }
      </div>
      @if (p.payments.length) {
        <section class="panel flex flex-wrap items-center gap-x-6 gap-y-3 px-5 py-4">
          @for (x of p.payments; track x.id) {
            <div>
              <div class="text-[13px] text-ink-muted">{{ i.t(x.method === 'BANK' ? 'hr.payroll.bank' : 'hr.payroll.cash') }}</div>
              <div class="tabular font-semibold"><bdi dir="ltr">EGP {{ egp(x.amount) }}</bdi> <span class="chip ms-1.5" [class]="x.status === 'PAID' ? 'bg-positive-soft! text-positive!' : 'bg-clock-soft! text-clock-ink!'">{{ i.t(x.status === 'PAID' ? 'hr.payroll.status.PAID' : 'hr.payroll.adv.TOPAY') }}</span></div>
              @if (finance()) {
                <a class="link text-[13px]" [routerLink]="['/accounting/payments', x.id]">{{ i.t('hr.payroll.payment', { n: x.number }) }}</a>
              }
            </div>
          }
          <span class="flex-1"></span>
          @if (p.entry && finance()) {
            <a class="link text-[13px]" [routerLink]="['/accounting/entries', p.entry.id]">{{ i.t('hr.payroll.entry', { n: p.entry.number }) }}</a>
          }
          @if (p.totals.bank && prepares()) {
            <button type="button" class="btn btn-secondary btn-sm" (click)="download(p)">{{ i.t('hr.payroll.bankFile') }}</button>
          }
        </section>
      }
      <section class="panel">
        <nv-panel-title>{{ i.t('hr.payroll.slipsOf') }}</nv-panel-title>
        <ul class="m-0 list-none p-0">
          @for (r of p.rows; track r.employeeId) {
            <li class="border-b border-line last:border-b-0">
              <button type="button" class="flex w-full cursor-pointer flex-wrap items-center gap-x-6 gap-y-1 border-0 bg-transparent px-5 py-3 text-start text-ink hover:bg-sunken" [attr.aria-expanded]="open() === r.employeeId" (click)="toggle(r)">
                <span class="min-w-0 flex-[1_1_240px]">
                  <span class="block font-semibold"><bdi>{{ r.name }}</bdi></span>
                  @if (r.jobTitle) {
                    <span class="block text-[13px] text-ink-muted"><bdi>{{ r.jobTitle }}</bdi></span>
                  }
                  @for (f of r.flags; track f) {
                    <span class="block text-[13px] font-medium" [class]="f === 'NEGATIVE' || f === 'NO_SALARY' ? 'text-urgent' : 'text-clock-ink'">{{ i.t('hr.payroll.flag.' + f) }}</span>
                  }
                </span>
                <span class="tabular text-end"><b><bdi dir="ltr">{{ egp(r.net) }}</bdi></b><span class="block text-[13px] text-ink-muted">{{ i.t(r.method === 'BANK' ? 'hr.payroll.bank' : 'hr.payroll.cash') }}</span></span>
                <nv-icon name="chevron" [size]="16" class="transition-transform" [class]="open() === r.employeeId ? '' : '-rotate-90 rtl:rotate-90'" />
              </button>
              @if (open() === r.employeeId) {
                <div class="flex flex-wrap gap-x-10 gap-y-4 px-5 pb-5" animate.enter="nv-enter">
                  <nv-payslip-lines class="min-w-0 flex-[1_1_320px]" [slip]="r" [removable]="removable(p, r)" [remove]="remove" />
                  @if (p.status === 'DRAFT' && prepares() && !r.mine) {
                    <form class="flex min-w-0 flex-[1_1_280px] flex-col gap-3" (ngSubmit)="add(r)">
                      <span class="font-semibold">{{ i.t('hr.payroll.add') }}</span>
                      <label class="field">{{ i.t('hr.payroll.kind') }}<nv-select [options]="kinds" [ariaLabel]="i.t('hr.payroll.kind')" [value]="kind()" (valueChange)="kind.set($any($event))" /></label>
                      <label class="field">{{ i.t('hr.payroll.amount') }}<input class="input" name="amount" dir="ltr" inputmode="decimal" [(ngModel)]="amount" /></label>
                      <label class="field">{{ i.t('hr.payroll.reason') }}<input class="input" name="reason" maxlength="300" dir="auto" [(ngModel)]="reason" /></label>
                      <button type="submit" class="btn btn-secondary btn-sm self-start" [disabled]="busy() || !amount().trim() || reason().trim().length < 2">{{ i.t('hr.payroll.save') }}</button>
                    </form>
                  }
                </div>
              }
            </li>
          } @empty {
            <li><nv-empty>{{ i.t('hr.payroll.nobody') }}</nv-empty></li>
          }
        </ul>
      </section>
    } @else if (q.error()) {
      <nv-notice tone="error">{{ message(q.error()) }}</nv-notice>
    } @else {
      <nv-empty>{{ i.t('common.loading') }}</nv-empty>
    }
  `,
})
export class PayrollMonthPage {
  protected readonly i = inject(I18n);
  protected readonly s = inject(Session);
  private readonly confirm = inject(Confirm);
  private readonly flash = inject(Flash);
  private readonly registry = inject(QueryRegistry);
  readonly month = input.required<string>();
  protected readonly q = query(() => ['payroll', this.month()], () => api.hr.payroll(this.month()));
  protected readonly name = computed(() => fmtMonth(this.month(), this.i.locale));
  protected readonly prepares = computed(() => this.s.has('CEO', 'HR', 'FINANCE'));
  protected readonly finance = computed(() => this.s.has('CEO', 'GM', 'FINANCE'));
  protected readonly open = signal('');
  protected readonly kinds: SelectOption[] = EXTRA_KINDS.map((k) => ({ value: k, label: this.i.t(`hr.payroll.line.${k}`) }));
  protected readonly kind = signal<ExtraKind>('BONUS');
  protected readonly amount = signal('');
  protected readonly reason = signal('');
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly egp = fmtEgp;
  protected readonly day = (d: string) => dayOf(this.i, d);
  protected readonly message = (e: unknown) => hrMessage(this.i, e);
  protected readonly status = (p: Payroll) => payrollStatus(this.i, { status: p.status, paid: p.status === 'APPROVED' && p.payments.every((x) => x.status === 'PAID') });
  protected readonly canTakeBack = (p: Payroll) => this.prepares() && (p.status === 'PENDING' ? !p.canDecide : p.status === 'APPROVED' && p.payments.every((x) => x.status !== 'PAID'));
  protected readonly removable = (p: Payroll, r: PayrollRow) => (p.status === 'DRAFT' && this.prepares() && !r.mine ? (l: PayLine) => EXTRA_KINDS.includes(l.kind as ExtraKind) : undefined);

  protected toggle(r: PayrollRow) {
    this.open.set(this.open() === r.employeeId ? '' : r.employeeId);
    this.amount.set('');
    this.reason.set('');
  }

  private async run(fn: () => Promise<Payroll>, ok: string): Promise<boolean> {
    this.busy.set(true);
    this.error.set('');
    try {
      this.q.set(await fn());
      this.flash.show(this.i.t(ok));
      this.registry.invalidate('payrolls', 'advances', 'fin-payments', 'fin-entries', 'fin-approver');
      return true;
    } catch (e) {
      this.error.set(this.message(e));
      // Whatever changed meanwhile shows at once.
      void this.q.reload();
      return false;
    } finally {
      this.busy.set(false);
    }
  }

  protected async add(r: PayrollRow) {
    const amount = parseEgp(this.amount());
    if (!amount) return this.error.set(this.i.t('hr.err.amount'));
    if (await this.run(() => api.hr.addExtra(this.month(), { employeeId: r.employeeId, kind: this.kind(), amount, reason: this.reason().trim() }), 'hr.payroll.added')) {
      this.amount.set('');
      this.reason.set('');
    }
  }
  protected readonly remove = (ref: string) => void this.run(() => api.hr.removeExtra(this.month(), ref), 'hr.payroll.removed');

  protected async send(p: Payroll) {
    const out = p.rows.filter((r) => r.flags.includes('NO_SALARY') && !r.lines.length).map((r) => r.name);
    const body = [this.i.t('hr.payroll.sendBody', { n: p.totals.people, amount: fmtEgp(p.totals.net) }), out.length ? this.i.t('hr.payroll.leaveOut', { names: out.join(this.i.locale === 'ar' ? '، ' : ', ') }) : ''].join(' ').trim();
    if (await this.confirm.ask({ title: this.i.t('hr.payroll.sendTitle', { month: this.name() }), body, confirm: this.i.t('hr.payroll.send') })) await this.run(() => api.hr.sendPayroll(this.month(), { net: p.totals.net, leaveOut: !!out.length }), 'hr.payroll.sent');
  }
  protected async approve(p: Payroll) {
    const ok = await this.confirm.ask({ title: this.i.t('hr.payroll.approveTitle', { month: this.name() }), body: this.i.t('hr.payroll.approveBody', { amount: fmtEgp(p.totals.net), n: p.totals.people }), confirm: this.i.t('hr.payroll.approve') });
    if (ok) await this.run(() => api.hr.decidePayroll(this.month(), { approve: true, net: p.totals.net }), 'hr.payroll.approved');
  }
  protected async reject(p: Payroll) {
    const note = await this.confirm.askReason({ title: this.i.t('hr.payroll.rejectTitle'), reasonLabel: this.i.t('hr.payroll.rejectWhy'), confirm: this.i.t('hr.payroll.reject') });
    if (note) await this.run(() => api.hr.decidePayroll(this.month(), { approve: false, net: p.totals.net, note }), 'hr.payroll.rejected');
  }
  protected async takeBack(p: Payroll) {
    const reason = await this.confirm.askReason({ title: this.i.t('hr.payroll.takeBackTitle', { month: this.name() }), body: this.i.t('hr.payroll.takeBackBody'), reasonLabel: this.i.t('hr.payroll.takeBackWhy'), confirm: this.i.t('hr.payroll.takeBack'), danger: p.status === 'APPROVED' });
    if (reason) await this.run(() => api.hr.takeBackPayroll(this.month(), reason), 'hr.payroll.takenBack');
  }
  protected download(p: Payroll) {
    const url = URL.createObjectURL(new Blob([bankCsv(p.rows, `Salary ${p.month}`)], { type: 'text/csv;charset=utf-8' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: `nova-salaries-${p.month}.csv` });
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }
}

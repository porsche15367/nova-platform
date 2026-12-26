import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { addMonths, fmtEgp, fmtMonth, INSURANCE_KNOWN_YEAR, parseEgp } from '@nova/shared';
import { api, ApiError, query, QueryRegistry } from '../../core/api';
import { hrMessage, today } from '../../core/hr';
import { I18n } from '../../core/i18n';
import { Flash } from '../../ui/flash';
import { Icon } from '../../ui/icons';
import { Select, type SelectOption } from '../../ui/select';
import { Empty, Notice } from '../../ui/ui';

/** From when, from where and by which rules salaries are paid. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, RouterLink, Empty, Icon, Notice, Select],
  host: { class: 'contents' },
  template: `
    <div class="flex items-center gap-3">
      <a routerLink="/payroll" class="grid h-11 w-11 place-items-center rounded-lg text-ink hover:bg-sunken" [attr.aria-label]="i.t('common.back')"><nv-icon name="arrow-left" /></a>
      <h1 class="m-0 text-2xl leading-8 font-semibold">{{ i.t('hr.payroll.setup') }}</h1>
    </div>
    @if (q.data(); as x) {
      <form class="panel flex max-w-3xl flex-col gap-6 p-5" (ngSubmit)="save()">
        <div class="grid grid-cols-2 gap-4 max-sm:grid-cols-1">
          <label class="field">{{ i.t('hr.payroll.first') }}
            @if (x.canChangeStart) {
              <nv-select [options]="months()" [ariaLabel]="i.t('hr.payroll.first')" [value]="first()" (valueChange)="first.set($event)" />
            } @else {
              <span class="py-2.5 font-normal">{{ month(first()) }}</span>
            }
            <span class="text-xs font-normal text-ink-muted">{{ i.t('hr.payroll.firstHint') }}</span>
          </label>
          <label class="field">{{ i.t('hr.payroll.payDay') }}<input class="input" type="number" name="payDay" min="1" max="31" required [(ngModel)]="payDay" /><span class="text-xs font-normal text-ink-muted">{{ i.t('hr.payroll.payDayHint') }}</span></label>
          <label class="field">{{ i.t('hr.payroll.bankAccount') }}<nv-select [options]="banks()" [ariaLabel]="i.t('hr.payroll.bankAccount')" [value]="bank()" (valueChange)="bank.set($event)" /></label>
          <label class="field">{{ i.t('hr.payroll.cashAccount') }}<nv-select [options]="boxes()" [ariaLabel]="i.t('hr.payroll.cashAccount')" [value]="cash()" (valueChange)="cash.set($event)" /></label>
        </div>
        <div class="flex flex-col gap-2">
          <label class="flex items-center gap-3 font-semibold"><input type="checkbox" name="late" class="h-5 w-5" [(ngModel)]="late" />{{ i.t('hr.payroll.late') }}</label>
          <p class="m-0 text-[13px] text-ink-muted">{{ i.t('hr.payroll.lateHint') }}</p>
          @if (late()) {
            <label class="field w-56">{{ i.t('hr.payroll.free') }}<input class="input" type="number" name="free" min="0" max="10000" required [(ngModel)]="free" /></label>
          }
        </div>
        <div class="flex flex-col gap-2">
          <label class="flex items-center gap-3 font-semibold"><input type="checkbox" name="tax" class="h-5 w-5" [(ngModel)]="tax" />{{ i.t('hr.payroll.tax') }}</label>
          <p class="m-0 text-[13px] text-ink-muted">{{ i.t('hr.payroll.taxHint') }}</p>
        </div>
        <div class="flex flex-col gap-2">
          <label class="flex items-center gap-3 font-semibold"><input type="checkbox" name="insurance" class="h-5 w-5" [(ngModel)]="insurance" />{{ i.t('hr.payroll.insurance') }}</label>
          <p class="m-0 text-[13px] text-ink-muted">{{ i.t('hr.payroll.insuranceHint', { year: x.law.from.slice(0, 4), employee: x.law.employee / 100, employer: x.law.employer / 100, min: egp(x.law.min), max: egp(x.law.max) }) }}</p>
          @if (insurance()) {
            @if (old()) {
              <nv-notice tone="warn">{{ i.t('hr.payroll.oldLaw', { year: known }) }}</nv-notice>
            }
            <label class="flex items-center gap-3"><input type="checkbox" name="own" class="h-5 w-5" [(ngModel)]="own" />{{ i.t('hr.payroll.ownLaw') }}</label>
            @if (own()) {
              <div class="grid grid-cols-4 gap-3 max-sm:grid-cols-2">
                <label class="field">{{ i.t('hr.payroll.lawMin') }}<input class="input" name="min" dir="ltr" inputmode="decimal" [(ngModel)]="min" /></label>
                <label class="field">{{ i.t('hr.payroll.lawMax') }}<input class="input" name="max" dir="ltr" inputmode="decimal" [(ngModel)]="max" /></label>
                <label class="field">{{ i.t('hr.payroll.lawEmployee') }}<input class="input" name="employee" type="number" step="0.01" min="0" max="100" [(ngModel)]="employee" /></label>
                <label class="field">{{ i.t('hr.payroll.lawEmployer') }}<input class="input" name="employer" type="number" step="0.01" min="0" max="100" [(ngModel)]="employer" /></label>
              </div>
            }
          }
        </div>
        @if (tax() || insurance()) {
          <p class="m-0 text-[13px]">{{ i.t('hr.payroll.confirmLaw') }}</p>
        }
        @if (!x.settings) {
          <nv-notice tone="info">{{ i.t('hr.payroll.handStops') }}@if (x.regulars.length) { {{ i.t('hr.payroll.regulars', { list: regulars() }) }}}</nv-notice>
        }
        @if (error()) {
          <nv-notice tone="error">{{ error() }}</nv-notice>
        }
        <button type="submit" class="btn btn-primary self-start" [disabled]="busy() || !first() || (!bank() && !cash())">{{ i.t('common.save') }}</button>
      </form>
    } @else if (q.error()) {
      <nv-notice tone="error">{{ noBooks() ? i.t('hr.payroll.noBooks') : message(q.error()) }}</nv-notice>
    } @else {
      <nv-empty>{{ i.t('common.loading') }}</nv-empty>
    }
  `,
})
export class PayrollSetupPage {
  protected readonly i = inject(I18n);
  private readonly flash = inject(Flash);
  private readonly router = inject(Router);
  private readonly registry = inject(QueryRegistry);
  protected readonly known = INSURANCE_KNOWN_YEAR;
  protected readonly old = signal(Number(today().slice(0, 4)) > INSURANCE_KNOWN_YEAR);
  protected readonly first = signal(today().slice(0, 7));
  protected readonly payDay = signal(28);
  protected readonly bank = signal('');
  protected readonly cash = signal('');
  protected readonly late = signal(true);
  protected readonly free = signal(60);
  protected readonly tax = signal(true);
  protected readonly insurance = signal(true);
  protected readonly own = signal(false);
  protected readonly min = signal('');
  protected readonly max = signal('');
  protected readonly employee = signal(0);
  protected readonly employer = signal(0);
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly egp = fmtEgp;
  protected readonly month = (m: string) => fmtMonth(m, this.i.locale);
  protected readonly message = (e: unknown) => hrMessage(this.i, e);
  /** Filled once, so a refresh behind the page never wipes what is being typed. */
  private filled = false;
  protected readonly q = query(() => ['payroll-setup'], async () => {
    const x = await api.hr.payrollSetup();
    if (!this.filled) {
      const [s, law] = [x.settings, x.settings?.law ?? x.law];
      this.min.set(String(law.min / 100));
      this.max.set(String(law.max / 100));
      this.employee.set(law.employee / 100);
      this.employer.set(law.employer / 100);
      if (s) {
        this.first.set(s.firstMonth);
        this.payDay.set(s.payDay);
        this.late.set(s.freeMinutes !== null);
        this.free.set(s.freeMinutes ?? 60);
        this.tax.set(s.tax);
        this.insurance.set(s.insurance);
        this.own.set(!!s.law);
      }
      this.bank.set(s ? (s.bankAccountId ?? '') : (x.accounts.find((a) => !a.cashBox)?.id ?? ''));
      this.cash.set(s ? (s.cashAccountId ?? '') : (x.accounts.find((a) => a.cashBox)?.id ?? ''));
      this.filled = true;
    }
    return x;
  });
  protected readonly noBooks = computed(() => {
    const e = this.q.error();
    return e instanceof ApiError && (e.body as { code?: string } | undefined)?.code === 'NOT_STARTED';
  });
  protected readonly months = computed<SelectOption[]>(() => [-2, -1, 0, 1, 2].map((n) => addMonths(today().slice(0, 7), n)).map((m) => ({ value: m, label: this.month(m) })));
  private options(box: boolean): SelectOption[] {
    return [{ value: '', label: this.i.t('hr.payroll.none') }, ...(this.q.data()?.accounts ?? []).filter((a) => a.cashBox === box).map((a) => ({ value: a.id, label: this.i.locale === 'ar' ? a.nameAr : a.nameEn }))];
  }
  protected readonly banks = computed(() => this.options(false));
  protected readonly boxes = computed(() => this.options(true));
  protected readonly regulars = computed(() => (this.q.data()?.regulars ?? []).map((r) => `${r.payee}: ${r.memo}`).join(this.i.locale === 'ar' ? '، ' : ', '));

  protected async save() {
    const [min, max] = [parseEgp(this.min()), parseEgp(this.max())];
    const own = this.insurance() && this.own();
    if (own && (!min || !max)) return this.error.set(this.i.t('hr.err.amount'));
    this.busy.set(true);
    this.error.set('');
    try {
      await api.hr.setPayroll({
        firstMonth: this.first(),
        payDay: Number(this.payDay()),
        bankAccountId: this.bank() || null,
        cashAccountId: this.cash() || null,
        freeMinutes: this.late() ? Number(this.free()) : null,
        tax: this.tax(),
        insurance: this.insurance(),
        law: own ? { min: min!, max: max!, employee: Math.round(Number(this.employee()) * 100), employer: Math.round(Number(this.employer()) * 100) } : null,
      });
      this.registry.invalidate('payroll-setup', 'payrolls', 'payroll', 'my-pay', 'fin-regulars', 'commission-approvals');
      this.flash.show(this.i.t('hr.payroll.saved'));
      await this.router.navigateByUrl('/payroll');
    } catch (e) {
      this.error.set(this.message(e));
    } finally {
      this.busy.set(false);
    }
  }
}

import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { fmtEgp, parseEgp, type EmployeeDetail, type SalaryItem } from '@nova/shared';
import { api } from '../../core/api';
import { dayOf, hrMessage, today } from '../../core/hr';
import { I18n } from '../../core/i18n';
import { Session } from '../../core/session';
import { Confirm } from '../../ui/confirm';
import { Flash } from '../../ui/flash';
import { Notice, PanelTitle } from '../../ui/ui';

/** What an employee is paid: the salary that counts, one waiting for the CEO, and the earlier ones. */
@Component({
  selector: 'nv-salary-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Notice, PanelTitle],
  host: { class: 'panel block' },
  template: `
    @let x = e();
    <nv-panel-title>{{ i.t('hr.salary') }}
      @if (!waiting() && !x.leftOn && !asking()) {
        <button aside type="button" class="btn btn-secondary btn-sm" (click)="open()">{{ i.t(x.salaryNow || x.salaryNext ? 'hr.changeSalary' : 'hr.setSalary') }}</button>
      }
    </nv-panel-title>
    <div class="flex flex-col gap-4 px-5 py-4">
      @if (x.salaryNow; as s) {
        <div>
          <div class="tabular text-[28px] leading-9 font-medium"><bdi dir="ltr">{{ egp(s.salary + s.allowances) }}</bdi> <span class="ms-1.5 text-base text-ink-muted">{{ i.t('hr.perMonth') }}</span></div>
          <div class="text-[13px] text-ink-muted">{{ i.t('hr.basic') }} <bdi dir="ltr">{{ egp(s.salary) }}</bdi> · {{ i.t('hr.allowances') }} <bdi dir="ltr">{{ egp(s.allowances) }}</bdi> · {{ i.t('hr.since', { day: day(s.startsOn) }) }}</div>
        </div>
      } @else {
        <p class="m-0 text-ink-muted">{{ i.t('hr.noSalary') }}</p>
      }
      @if (x.salaryNext; as s) {
        <p class="m-0">{{ i.t('hr.nextSalary', { day: day(s.startsOn), total: egp(s.salary + s.allowances) }) }}</p>
      }
      @if (waiting(); as w) {
        <div class="flex flex-col gap-3 rounded-lg bg-clock-soft p-4">
          <div>
            <div class="font-semibold">{{ i.t('hr.nextSalary', { day: day(w.startsOn), total: egp(w.salary + w.allowances) }) }}</div>
            <div class="text-[13px]">{{ i.t('hr.basic') }} <bdi dir="ltr">{{ egp(w.salary) }}</bdi> · {{ i.t('hr.allowances') }} <bdi dir="ltr">{{ egp(w.allowances) }}</bdi></div>
            @if (w.reason) {
              <div class="text-[13px]"><bdi>{{ w.reason }}</bdi></div>
            }
            <div class="text-[13px]">{{ i.t('hr.askedBy', { name: w.askedBy.name, at: i.dt(w.askedAt) }) }}</div>
          </div>
          <div class="flex flex-wrap gap-2">
            @if (ceo()) {
              <button type="button" class="btn btn-primary btn-sm" [disabled]="busy()" (click)="decide(w, true)">{{ i.t('hr.approve') }}</button>
              <button type="button" class="btn btn-secondary btn-sm" [disabled]="busy()" (click)="decide(w, false)">{{ i.t('hr.reject') }}</button>
            } @else {
              <span class="self-center text-[13px] font-semibold">{{ i.t('hr.status.PENDING') }}</span>
              <button type="button" class="btn btn-secondary btn-sm" [disabled]="busy()" (click)="takeBack(w)">{{ i.t('hr.takeBack') }}</button>
            }
          </div>
        </div>
      }
      @if (asking()) {
        <form class="flex flex-col gap-3 rounded-lg border border-dashed border-line-strong p-4" (submit)="$event.preventDefault(); ask()">
          <div class="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
            <label class="field">{{ i.t('hr.basic') }}<input class="input" dir="ltr" inputmode="decimal" [value]="salary()" (input)="salary.set(val($event))" /></label>
            <label class="field">{{ i.t('hr.allowances') }}<input class="input" dir="ltr" inputmode="decimal" [value]="allowances()" (input)="allowances.set(val($event))" /></label>
            <label class="field">{{ i.t('hr.from') }}<input class="input" type="date" [min]="x.startDate ?? ''" [value]="from()" (input)="from.set(val($event))" /></label>
            <label class="field">{{ i.t('hr.reason') }} ({{ i.t('hr.optional') }})<input class="input" maxlength="300" dir="auto" [value]="reason()" (input)="reason.set(val($event))" /></label>
          </div>
          <p class="m-0 text-[13px] text-ink-muted">{{ i.t(ceo() ? 'hr.ceoHint' : 'hr.askHint') }}</p>
          <div class="flex flex-wrap gap-2">
            <button type="submit" class="btn btn-primary" [disabled]="busy()">{{ i.t(ceo() ? 'hr.save' : 'hr.send') }}</button>
            <button type="button" class="btn btn-ghost" (click)="asking.set(false)">{{ i.t('common.cancel') }}</button>
          </div>
        </form>
      }
      @if (error()) {
        <nv-notice tone="error">{{ error() }}</nv-notice>
      }
      @if (x.salaries.length > 1) {
        <details>
          <summary class="cursor-pointer text-[13px] font-semibold text-action">{{ i.t('hr.earlier') }}</summary>
          <ul class="m-0 mt-2 flex list-none flex-col gap-2 p-0 text-[13px]">
            @for (s of x.salaries; track s.id) {
              <li class="border-b border-line pb-2 last:border-b-0">
                <span class="font-semibold"><bdi dir="ltr">{{ egp(s.salary + s.allowances) }}</bdi></span> · {{ day(s.startsOn) }} · {{ i.t('hr.status.' + s.status) }}
                @if (s.decidedBy; as d) {
                  <span class="block text-ink-muted">{{ i.t('hr.decidedBy', { name: d.name, at: i.dt(s.decidedAt) }) }}@if (s.note) {: <bdi>{{ s.note }}</bdi>}</span>
                }
              </li>
            }
          </ul>
        </details>
      }
    </div>
  `,
})
export class SalaryPanel {
  protected readonly i = inject(I18n);
  private readonly confirm = inject(Confirm);
  private readonly flash = inject(Flash);
  readonly e = input.required<EmployeeDetail>();
  readonly changed = output<void>();
  protected readonly egp = fmtEgp;
  protected readonly day = (d: string) => dayOf(this.i, d);
  protected readonly val = (ev: Event) => (ev.target as HTMLInputElement).value;
  private readonly s = inject(Session);
  protected readonly ceo = computed(() => this.s.has('CEO'));
  protected readonly waiting = computed(() => this.e().salaries.find((s) => s.status === 'PENDING') ?? null);
  protected readonly asking = signal(false);
  protected readonly salary = signal('');
  protected readonly allowances = signal('');
  protected readonly from = signal('');
  protected readonly reason = signal('');
  protected readonly busy = signal(false);
  protected readonly error = signal('');

  protected open() {
    const now = this.e().salaryNow;
    this.salary.set(now ? String(now.salary / 100) : '');
    this.allowances.set(now ? String(now.allowances / 100) : '');
    this.from.set(now ? '' : (this.e().startDate ?? today()));
    this.reason.set('');
    this.error.set('');
    this.asking.set(true);
  }

  private async run(fn: () => Promise<unknown>, ok: string) {
    this.busy.set(true);
    this.error.set('');
    try {
      await fn();
      this.asking.set(false);
      this.flash.show(this.i.t(ok));
      this.changed.emit();
    } catch (e) {
      this.error.set(hrMessage(this.i, e));
    } finally {
      this.busy.set(false);
    }
  }

  protected ask() {
    const salary = parseEgp(this.salary());
    const allowances = this.allowances().trim() ? parseEgp(this.allowances()) : 0;
    if (!salary || allowances === null) return this.error.set(this.i.t('hr.err.amount'));
    if (!this.from()) return this.error.set(this.i.t('hr.err.day'));
    void this.run(() => api.hr.askSalary(this.e().id, { salary, allowances, startsOn: this.from(), reason: this.reason().trim() || null }), this.ceo() ? 'hr.salarySaved' : 'hr.sent');
  }

  protected async decide(s: SalaryItem, approve: boolean) {
    const note = approve ? undefined : await this.confirm.askReason({ title: this.i.t('hr.rejectTitle'), confirm: this.i.t('hr.reject'), reasonLabel: this.i.t('hr.rejectWhy'), danger: true });
    if (note === null) return;
    await this.run(() => api.hr.decideSalary(this.e().id, s.id, approve, note), approve ? 'hr.approved' : 'hr.rejected');
  }

  protected takeBack(s: SalaryItem) {
    void this.run(() => api.hr.cancelSalary(this.e().id, s.id), 'hr.takenBack');
  }
}

import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { LEAVE_KINDS, PAY_CHOICE_KINDS, PAY_CHOICES, type LeaveKind } from '@nova/shared';
import { api, query, QueryRegistry } from '../../core/api';
import { daysText, hrMessage, today } from '../../core/hr';
import { I18n } from '../../core/i18n';
import { Flash } from '../../ui/flash';
import { Icon } from '../../ui/icons';
import { Select, type SelectOption } from '../../ui/select';
import { Notice } from '../../ui/ui';

/** Asking for time off, or HR entering it for someone. An employee sees what it takes from their days before sending. */
@Component({
  selector: 'nv-leave-form',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, Icon, Notice, Select],
  host: { class: 'block', 'animate.enter': 'nv-enter' },
  template: `
    <form class="flex flex-col gap-3 border-b border-line px-5 py-4" (ngSubmit)="send()">
      <label class="field">{{ i.t('hr.time.which') }}<nv-select [options]="kinds" [ariaLabel]="i.t('hr.time.which')" [value]="kind()" (valueChange)="kind.set($any($event))" /></label>
      <p class="m-0 text-[13px] text-ink-muted">{{ i.t('hr.time.hint.' + kind()) }}</p>
      <div class="flex flex-wrap gap-3">
        <label class="field flex-[1_1_150px]">{{ i.t(oneDay() ? 'hr.time.day' : 'hr.time.from') }}<input class="input" type="date" name="from" required [ngModel]="from()" (ngModelChange)="setFrom($event)" /></label>
        @if (oneDay()) {
          <label class="field flex-[1_1_110px]">{{ i.t('hr.time.start') }}<input class="input" type="time" name="starts" required [(ngModel)]="starts" /></label>
          <label class="field flex-[1_1_110px]">{{ i.t('hr.time.end') }}<input class="input" type="time" name="ends" required [(ngModel)]="ends" /></label>
        } @else {
          <label class="field flex-[1_1_150px]">{{ i.t('hr.time.to') }}<input class="input" type="date" name="to" required [min]="from()" [(ngModel)]="to" /></label>
        }
      </div>
      <label class="field">{{ i.t('hr.time.reason') }}@if (kind() !== 'OTHER') { ({{ i.t('hr.optional') }})}<input class="input" name="reason" maxlength="300" dir="auto" [required]="kind() === 'OTHER'" [(ngModel)]="reason" /></label>
      @if (employeeId()) {
        @if (choosesPay()) {
          <label class="field">{{ i.t('hr.time.pay') }}<nv-select [options]="pays" [ariaLabel]="i.t('hr.time.pay')" [value]="pay()" (valueChange)="pay.set($event)" /></label>
        }
      } @else if (kind() === 'SICK' || kind() === 'OTHER') {
        <label class="btn btn-secondary max-w-full cursor-pointer self-start focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-action">
          <nv-icon [name]="file() ? 'check' : 'upload'" /><span class="truncate"><bdi>{{ file()?.name ?? i.t('hr.time.paper') }}</bdi></span>
          <input type="file" accept="application/pdf,image/*" class="sr-only" (change)="pick($event)" />
        </label>
      }
      @if (preview.data(); as p) {
        @if (range() && !oneDay()) {
          <p class="m-0 text-[13px] font-medium">{{ i.t('hr.time.takes', { days: days(p.days) }) }}@if (p.left !== null && p.left >= 0) { {{ i.t('hr.time.leaves', { n: p.left }) }}}</p>
          @if (p.meetings) {
            <nv-notice tone="warn">{{ i.t('hr.time.meetings', { n: p.meetings }) }}</nv-notice>
          }
          @if (p.interviews) {
            <nv-notice tone="warn">{{ i.t('hr.time.interviews', { n: p.interviews }) }}</nv-notice>
          }
        }
      }
      @if (error()) {
        <nv-notice tone="error">{{ error() }}</nv-notice>
      }
      <div class="flex flex-wrap gap-2">
        <button type="submit" class="btn btn-primary btn-sm" [disabled]="busy() || !ready()">{{ i.t(employeeId() ? 'hr.time.save' : 'hr.time.send') }}</button>
        <button type="button" class="btn btn-ghost btn-sm" (click)="closed.emit()">{{ i.t('common.cancel') }}</button>
      </div>
    </form>
  `,
})
export class LeaveForm {
  protected readonly i = inject(I18n);
  private readonly flash = inject(Flash);
  private readonly registry = inject(QueryRegistry);
  /** Set when HR enters it for someone. */
  readonly employeeId = input<string>();
  readonly closed = output<void>();
  protected readonly kinds: SelectOption[] = LEAVE_KINDS.map((k) => ({ value: k, label: this.i.t(`hr.time.kind.${k}`) }));
  protected readonly pays: SelectOption[] = PAY_CHOICES.map((n) => ({ value: String(n), label: this.i.t('hr.time.payPart', { n }) }));
  protected readonly kind = signal<LeaveKind>('ANNUAL');
  protected readonly from = signal(today());
  protected readonly to = signal(today());
  protected readonly starts = signal('');
  protected readonly ends = signal('');
  protected readonly reason = signal('');
  protected readonly pay = signal('100');
  protected readonly file = signal<File | null>(null);
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly oneDay = computed(() => this.kind() === 'HOURS');
  protected readonly choosesPay = computed(() => PAY_CHOICE_KINDS.includes(this.kind()));
  protected readonly range = computed(() => !!this.from() && !!this.to() && this.to() >= this.from());
  protected readonly ready = computed(() =>
    this.oneDay() ? !!this.from() && !!this.starts() && this.ends() > this.starts() : this.range() && (this.kind() !== 'OTHER' || this.reason().trim().length > 1),
  );
  protected readonly preview = query(
    () => (this.employeeId() || this.oneDay() || !this.range() ? null : ['leave-preview', this.kind(), this.from(), this.to()]),
    () => api.hr.previewLeave({ kind: this.kind(), from: this.from(), to: this.to() }),
  );
  protected readonly days = (n: number) => daysText(this.i, n);

  protected setFrom(day: string) {
    this.from.set(day);
    if (this.to() < day) this.to.set(day);
  }
  protected pick(e: Event) {
    const box = e.target as HTMLInputElement;
    this.file.set(box.files?.[0] ?? null);
    box.value = '';
  }

  protected async send() {
    if (!this.ready()) return;
    const hours = this.oneDay();
    const b = { kind: this.kind(), from: this.from(), to: hours ? this.from() : this.to(), startsAt: hours ? this.starts() : null, endsAt: hours ? this.ends() : null, reason: this.reason().trim() || null };
    const id = this.employeeId();
    this.busy.set(true);
    this.error.set('');
    try {
      const file = this.choosesPay() ? this.file() : null;
      if (id) await api.hr.enterLeave(id, { ...b, ...(this.choosesPay() ? { pay: Number(this.pay()) } : {}) });
      else {
        const made = await api.hr.askLeave(b);
        // The request is in even when its paper fails; the paper can be added from the list.
        if (file) await api.hr.addLeavePaper(made.id, file, file.name).catch((e) => this.flash.show(hrMessage(this.i, e)));
      }
      this.flash.show(this.i.t(id ? 'hr.time.entered' : 'hr.time.sent'));
      this.registry.invalidate('my-leave', 'leave-of', 'leave-waiting', 'leave-upcoming', 'my-attendance', 'attendance-of', 'my-today');
      this.closed.emit();
    } catch (e) {
      this.error.set(hrMessage(this.i, e));
    } finally {
      this.busy.set(false);
    }
  }
}

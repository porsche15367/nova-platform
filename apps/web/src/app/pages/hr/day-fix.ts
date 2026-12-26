import { ChangeDetectionStrategy, Component, computed, inject, input, OnInit, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ATTENDANCE_STATUSES, type AttendanceDay, type AttendanceStatus } from '@nova/shared';
import { api, QueryRegistry } from '../../core/api';
import { dayOf, hrMessage } from '../../core/hr';
import { I18n } from '../../core/i18n';
import { Flash } from '../../ui/flash';
import { Select, type SelectOption } from '../../ui/select';
import { Notice } from '../../ui/ui';

/** Correcting a day: the employee asks for the times they worked, and HR says what the day was. */
@Component({
  selector: 'nv-day-fix',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, Notice, Select],
  host: { class: 'block', 'animate.enter': 'nv-enter' },
  template: `
    <form class="flex flex-col gap-3 rounded-lg border border-dashed border-line-strong p-4" (ngSubmit)="send()">
      <div class="font-semibold">{{ i.t('hr.att.fixTitle', { day: day(d().day) }) }}</div>
      <div class="flex flex-wrap gap-3">
        @if (employeeId()) {
          <label class="field flex-[1_1_200px]">{{ i.t('hr.att.fixStatus') }}<nv-select [options]="statuses" [ariaLabel]="i.t('hr.att.fixStatus')" [value]="status()" (valueChange)="status.set($any($event))" /></label>
        }
        @if (status() === 'PRESENT') {
          <label class="field flex-[1_1_120px]">{{ i.t('hr.att.fixIn') }}<input class="input" type="time" name="in" required [(ngModel)]="checkIn" /></label>
          <label class="field flex-[1_1_120px]">{{ i.t('hr.att.fixOut') }}<input class="input" type="time" name="out" [(ngModel)]="checkOut" /></label>
        }
        <label class="field flex-[2_1_240px]">{{ i.t('hr.att.fixWhy') }}<input class="input" name="why" required minlength="2" maxlength="300" dir="auto" [(ngModel)]="why" /></label>
      </div>
      <p class="m-0 text-[13px] text-ink-muted">{{ i.t(employeeId() ? 'hr.att.fixTell' : 'hr.att.fixHint') }}</p>
      @if (error()) {
        <nv-notice tone="error">{{ error() }}</nv-notice>
      }
      <div class="flex flex-wrap gap-2">
        <button type="submit" class="btn btn-primary btn-sm" [disabled]="busy() || !ready()">{{ i.t(employeeId() ? 'hr.att.fixSave' : 'hr.att.fixSend') }}</button>
        <button type="button" class="btn btn-ghost btn-sm" (click)="closed.emit()">{{ i.t('common.cancel') }}</button>
      </div>
    </form>
  `,
})
export class DayFix implements OnInit {
  protected readonly i = inject(I18n);
  private readonly flash = inject(Flash);
  private readonly registry = inject(QueryRegistry);
  readonly d = input.required<AttendanceDay>();
  /** Set when HR corrects someone's day. Without it, the reader asks about their own. */
  readonly employeeId = input<string>();
  readonly closed = output<void>();
  protected readonly statuses: SelectOption[] = ATTENDANCE_STATUSES.map((v) => ({ value: v, label: this.i.t(`hr.att.status.${v}`) }));
  protected readonly status = signal<AttendanceStatus>('PRESENT');
  protected readonly checkIn = signal('');
  protected readonly checkOut = signal('');
  protected readonly why = signal('');
  protected readonly ready = computed(() => this.why().trim().length > 1 && (this.status() !== 'PRESENT' || !!this.checkIn()));
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly day = (d: string) => dayOf(this.i, d);

  ngOnInit() {
    const d = this.d();
    this.checkIn.set(d.checkIn ?? d.dueIn ?? '');
    this.checkOut.set(d.checkOut ?? '');
  }

  protected async send() {
    if (!this.ready()) return;
    const present = this.status() === 'PRESENT';
    const b = { checkIn: present ? this.checkIn() : null, checkOut: present ? this.checkOut() || null : null, reason: this.why().trim() };
    const id = this.employeeId();
    this.busy.set(true);
    this.error.set('');
    try {
      await (id ? api.hr.fixDay(id, this.d().day, { ...b, status: this.status() }) : api.hr.askFix({ ...b, day: this.d().day }));
      this.flash.show(this.i.t(id ? 'hr.att.fixSaved' : 'hr.att.fixSent'));
      this.registry.invalidate('attendance', 'attendance-fixes', 'attendance-of', 'my-attendance', 'my-today');
      this.closed.emit();
    } catch (e) {
      this.error.set(hrMessage(this.i, e));
    } finally {
      this.busy.set(false);
    }
  }
}

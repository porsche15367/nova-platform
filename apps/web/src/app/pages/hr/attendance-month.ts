import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { FIX_DAYS, fmtWeekday, type AttendanceDay, type AttendanceFix } from '@nova/shared';
import { api, query } from '../../core/api';
import { clockOf, hrMessage, today } from '../../core/hr';
import { I18n } from '../../core/i18n';
import { Flash } from '../../ui/flash';
import { CheckInCard } from '../../ui/check-in';
import { Empty, Notice, PanelTitle } from '../../ui/ui';
import { DayFix } from './day-fix';
import { notesOf, STATE_CHIP, timesOf } from './day-text';

/** A month of someone's attendance. An employee sees their own, with today's check-in on top; HR sees it on the employee file. */
@Component({
  selector: 'nv-attendance-month',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CheckInCard, DayFix, Empty, Notice, PanelTitle],
  host: { class: 'panel block' },
  template: `
    <nv-panel-title>{{ i.t('hr.att.mineTitle') }}
      <input aside class="input h-9! w-40" type="month" [attr.aria-label]="i.t('hr.att.month')" [max]="now.slice(0, 7)" [value]="month()" (change)="pick($event)" />
    </nv-panel-title>
    @if (!employeeId()) {
      <nv-check-in class="border-b border-line" />
    }
    @if (q.data(); as m) {
      @if (m.days.length) {
        <div class="border-b border-line px-5 py-3 text-[13px] font-medium">{{ i.t('hr.att.sums', { present: m.sums.present, absent: m.sums.absent, leave: m.sums.leave, late: m.sums.lateDays, minutes: i.dur(m.sums.lateMinutes) }) }}</div>
        <ul class="m-0 max-h-[420px] list-none overflow-y-auto p-0">
          @for (d of m.days; track d.day) {
            <li class="flex flex-col gap-2 border-b border-line px-5 py-2.5 last:border-b-0">
              <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span class="w-28 shrink-0">{{ day(d.day) }}</span>
                <span class="chip" [class]="chip[d.state]">{{ i.t('hr.att.state.' + d.state) }}</span>
                <span class="tabular min-w-0 flex-1 text-[13px] max-sm:order-last max-sm:basis-full max-sm:empty:hidden">@if (d.checkIn) {<bdi>{{ times(d) }}</bdi>}</span>
                @if (canFix(d) && fixing() !== d.day) {
                  <button type="button" class="link ms-auto text-[13px]" (click)="fixing.set(d.day)">{{ i.t(employeeId() ? 'hr.att.fix' : 'hr.att.askFix') }}</button>
                }
              </div>
              @for (n of notes(d); track n) {
                <div class="text-[13px] text-ink-muted"><bdi>{{ n }}</bdi></div>
              }
              @for (f of asked().get(d.day) ?? []; track f.id) {
                <div class="flex flex-wrap items-center gap-x-3 text-[13px]">
                  <span>{{ i.t('hr.att.asked', { from: clock(f.checkIn), to: clock(f.checkOut) }) }} · {{ i.t('hr.att.fixState.' + f.status) }}@if (f.note) {: <bdi>{{ f.note }}</bdi>}</span>
                  @if (f.status === 'PENDING' && !employeeId()) {
                    <button type="button" class="link" (click)="cancel(f)">{{ i.t('hr.att.cancel') }}</button>
                  }
                </div>
              }
              @if (fixing() === d.day) {
                <nv-day-fix [d]="d" [employeeId]="employeeId()" (closed)="fixing.set('')" />
              }
            </li>
          }
        </ul>
      } @else if (m.ready || employeeId()) {
        <nv-empty>{{ i.t(m.ready ? 'hr.att.noDays' : 'hr.att.notReady') }}</nv-empty>
      }
    } @else if (q.error()) {
      <nv-notice tone="error" class="m-4">{{ message(q.error()) }}</nv-notice>
    } @else {
      <nv-empty>{{ i.t('common.loading') }}</nv-empty>
    }
  `,
})
export class AttendanceMonthPanel {
  protected readonly i = inject(I18n);
  private readonly flash = inject(Flash);
  readonly employeeId = input<string>();
  /** False where the reader may only look, such as HR on their own file. */
  readonly editable = input(true);
  protected readonly now = today();
  protected readonly chip = STATE_CHIP;
  protected readonly month = signal(this.now.slice(0, 7));
  protected readonly fixing = signal('');
  protected readonly q = query(
    () => (this.employeeId() ? ['attendance-of', this.employeeId()!, this.month()] : ['my-attendance', this.month()]),
    () => (this.employeeId() ? api.hr.attendanceOf(this.employeeId()!, this.month()) : api.hr.myAttendance(this.month())),
  );
  /** What was asked for each day. HR's own corrections already show on the day itself. */
  protected readonly asked = computed(() => {
    const by = new Map<string, AttendanceFix[]>();
    for (const f of this.q.data()?.fixes ?? []) if (f.status === 'PENDING' || f.status === 'REJECTED') by.set(f.day, [...(by.get(f.day) ?? []), f]);
    return by;
  });
  private readonly oldest = new Date(Date.parse(`${this.now}T00:00:00Z`) - FIX_DAYS * 86_400_000).toISOString().slice(0, 10);
  protected readonly day = (d: string) => fmtWeekday(d, this.i.locale);
  protected readonly times = (d: AttendanceDay) => timesOf(this.i, d);
  protected readonly notes = (d: AttendanceDay) => notesOf(this.i, d, d.day < this.now);
  protected readonly clock = (t: string | null) => (t ? clockOf(this.i, t) : this.i.t('hr.att.dash'));
  protected readonly message = (e: unknown) => hrMessage(this.i, e);
  protected canFix(d: AttendanceDay) {
    const waiting = !this.employeeId() && this.asked().get(d.day)?.some((f) => f.status === 'PENDING');
    return this.editable() && !waiting && d.day >= this.oldest;
  }
  protected pick(e: Event) {
    const v = (e.target as HTMLInputElement).value;
    if (v) this.month.set(v);
  }
  protected async cancel(f: AttendanceFix) {
    try {
      await api.hr.cancelFix(f.id);
    } catch (e) {
      this.flash.show(this.message(e));
    }
    await this.q.reload();
  }
}

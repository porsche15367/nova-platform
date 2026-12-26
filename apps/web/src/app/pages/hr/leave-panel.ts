import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import type { EmployeeLeave, LeaveItem, OwnLeave } from '@nova/shared';
import { api, query, QueryRegistry } from '../../core/api';
import { dayOf, daysText, hrMessage, leaveDates, leaveStatus, today } from '../../core/hr';
import { I18n } from '../../core/i18n';
import { Confirm } from '../../ui/confirm';
import { Flash } from '../../ui/flash';
import { Empty, Notice, PanelTitle } from '../../ui/ui';
import { LeaveCut } from './leave-cut';
import { LeaveForm } from './leave-form';

/** Days left and every request. An employee asks and takes back; on the employee file HR enters, corrects and ends early. */
@Component({
  selector: 'nv-leave-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, Empty, LeaveCut, LeaveForm, Notice, PanelTitle],
  host: { class: 'panel block' },
  template: `
    <nv-panel-title>{{ i.t('hr.time.mine') }}
      @if (editable() && !open()) {
        <button aside type="button" class="btn btn-sm" [class]="employeeId() ? 'btn-secondary' : 'btn-primary'" (click)="open.set('form')">{{ i.t(employeeId() ? 'hr.time.enter' : 'hr.time.ask') }}</button>
      }
    </nv-panel-title>
    @if (open() === 'form') {
      <nv-leave-form [employeeId]="employeeId()" (closed)="open.set('')" />
    }
    @if (q.data(); as o) {
      @let b = o.balance;
      <div class="flex flex-wrap items-end gap-x-6 gap-y-2 border-b border-line px-5 py-4">
        @if (b.year; as y) {
          <div>
            <div class="text-[13px] text-ink-muted">{{ i.t('hr.time.left') }}</div>
            <div class="tabular text-[28px] leading-9 font-medium">{{ b.left }}</div>
          </div>
          <div class="min-w-0 flex-[1_1_220px] text-[13px] text-ink-muted">
            <div>{{ i.t('hr.time.ofYear', { days: y.days, used: b.used }) }}@if (b.waiting) { · {{ i.t('hr.time.pending', { n: b.waiting }) }}}</div>
            <div>{{ i.t('hr.time.casual', { n: b.casualLeft }) }}</div>
            <div>{{ i.t(b.annualFrom && b.annualFrom > now ? 'hr.time.notBefore' : 'hr.time.until', { day: day(b.annualFrom && b.annualFrom > now ? b.annualFrom : y.to) }) }}</div>
          </div>
        } @else {
          <div class="text-ink-muted">{{ i.t(employeeId() ? 'hr.time.noStartHr' : 'hr.time.noStart') }}</div>
        }
        @if (employeeId() && editable() && open() !== 'days') {
          <button type="button" class="link text-[13px]" (click)="openDays()">{{ i.t('hr.time.adjust') }}</button>
        }
      </div>
      @if (open() === 'days') {
        <div class="flex flex-col gap-4 border-b border-line px-5 py-4" animate.enter="nv-enter">
          <form class="flex flex-col gap-3" (ngSubmit)="adjust()">
            <p class="m-0 text-[13px] text-ink-muted">{{ i.t('hr.time.adjustHint') }}</p>
            <div class="flex flex-wrap items-end gap-3">
              <label class="field flex-[1_1_140px]">{{ i.t('hr.time.adjustDays') }}<input class="input" type="number" name="n" step="1" min="-365" max="365" dir="ltr" [(ngModel)]="add" /></label>
              <label class="field flex-[2_1_200px]">{{ i.t('hr.time.reason') }}<input class="input" name="why" maxlength="300" dir="auto" [(ngModel)]="why" /></label>
              <button type="submit" class="btn btn-primary btn-sm" [disabled]="busy() || !add() || why().trim().length < 2">{{ i.t('hr.time.save') }}</button>
            </div>
          </form>
          <form class="flex flex-wrap items-end gap-3" (ngSubmit)="ownDays()">
            <label class="field flex-[1_1_200px]">{{ i.t('hr.time.ownDays') }}<input class="input" type="number" name="own" step="1" min="15" max="90" dir="ltr" [placeholder]="i.t('hr.time.byLaw')" [(ngModel)]="own" /></label>
            <button type="submit" class="btn btn-secondary btn-sm" [disabled]="busy()">{{ i.t('hr.time.save') }}</button>
            <span class="w-full text-[13px] text-ink-muted">{{ i.t('hr.time.ownDaysHint') }}</span>
          </form>
          <button type="button" class="btn btn-ghost btn-sm self-start" (click)="open.set('')">{{ i.t('common.close') }}</button>
        </div>
      }
      @if (error()) {
        <nv-notice tone="error" class="m-4">{{ error() }}</nv-notice>
      }
      <ul class="m-0 max-h-[420px] list-none overflow-y-auto p-0">
        @for (r of o.items; track r.id) {
          <li class="flex flex-col gap-1 border-b border-line px-5 py-3 last:border-b-0">
            <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span class="font-semibold">{{ i.t('hr.time.kind.' + r.kind) }}</span>
              <span class="chip" [class]="status(r).chip">{{ status(r).text }}</span>
            </div>
            <div class="text-[13px]"><bdi>{{ dates(r) }}</bdi>@if (r.kind !== 'HOURS') { · {{ days(r.days) }}}@if (r.pay < 100 && r.status === 'APPROVED') { · {{ i.t('hr.time.pay') }} {{ i.t('hr.time.payPart', { n: r.pay }) }}}</div>
            @if (r.reason) {
              <div class="text-[13px] text-ink-muted"><bdi>{{ r.reason }}</bdi></div>
            }
            @if (r.note) {
              <div class="text-[13px] text-ink-muted">@if (r.decidedBy) {<bdi>{{ r.decidedBy.name }}</bdi>: }<bdi>{{ r.note }}</bdi></div>
            }
            <div class="flex flex-wrap gap-x-4 text-[13px] empty:hidden">
              @if (r.paper) {
                <button type="button" class="link" (click)="openPaper(r)">{{ i.t('hr.time.openPaper') }}</button>
              }
              @if (!employeeId() && canPaper(r)) {
                <label class="link cursor-pointer focus-within:outline-2 focus-within:outline-action">{{ i.t('hr.time.addPaper') }}<input type="file" accept="application/pdf,image/*" class="sr-only" (change)="paper(r, $event)" /></label>
              }
              @if (!employeeId() && canTakeBack(r)) {
                <button type="button" class="link" [disabled]="busy()" (click)="takeBack(r)">{{ i.t('hr.time.cancel') }}</button>
              }
              @if (employeeId() && editable() && r.status === 'APPROVED' && cutting() !== r.id) {
                <button type="button" class="link" (click)="cutting.set(r.id)">{{ i.t('hr.time.cut') }}</button>
              }
            </div>
            @if (cutting() === r.id) {
              <nv-leave-cut [r]="r" (closed)="cutting.set('')" />
            }
          </li>
        } @empty {
          <li><nv-empty>{{ i.t('hr.time.none') }}</nv-empty></li>
        }
      </ul>
    } @else if (q.error()) {
      <nv-notice tone="error" class="m-4">{{ message(q.error()) }}</nv-notice>
    } @else {
      <nv-empty>{{ i.t('common.loading') }}</nv-empty>
    }
  `,
})
export class LeavePanel {
  protected readonly i = inject(I18n);
  private readonly confirm = inject(Confirm);
  private readonly flash = inject(Flash);
  private readonly registry = inject(QueryRegistry);
  readonly employeeId = input<string>();
  /** False where the reader may only look, such as HR on their own file. */
  readonly editable = input(true);
  protected readonly now = today();
  protected readonly q = query<OwnLeave | EmployeeLeave>(
    () => (this.employeeId() ? ['leave-of', this.employeeId()!] : ['my-leave']),
    () => (this.employeeId() ? api.hr.leaveOf(this.employeeId()!) : api.hr.myLeave()),
  );
  protected readonly open = signal<'' | 'form' | 'days'>('');
  protected readonly cutting = signal('');
  protected readonly add = signal<number | null>(null);
  protected readonly why = signal('');
  protected readonly own = signal<number | null>(null);
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  private readonly contract = computed(() => (this.q.data() as EmployeeLeave | undefined)?.ownDays ?? null);
  protected readonly day = (d: string) => dayOf(this.i, d);
  protected readonly days = (n: number) => daysText(this.i, n);
  protected readonly dates = (r: LeaveItem) => leaveDates(this.i, r);
  protected readonly status = (r: LeaveItem) => leaveStatus(this.i, r);
  protected readonly message = (e: unknown) => hrMessage(this.i, e);
  protected readonly canPaper = (r: LeaveItem) => !r.paper && (r.kind === 'SICK' || r.kind === 'OTHER' || r.kind === 'MATERNITY') && r.status !== 'REJECTED' && r.status !== 'CANCELLED';
  protected readonly canTakeBack = (r: LeaveItem) => r.status === 'MANAGER' || r.status === 'HR' || (r.status === 'APPROVED' && r.from > this.now);

  protected openDays() {
    this.own.set(this.contract());
    this.open.set('days');
  }

  private async run(fn: () => Promise<unknown>, ok: string): Promise<boolean> {
    this.busy.set(true);
    this.error.set('');
    try {
      await fn();
      if (ok) this.flash.show(this.i.t(ok));
      this.registry.invalidate('my-leave', 'leave-of', 'leave-waiting', 'leave-upcoming', 'my-attendance', 'my-today');
      return true;
    } catch (e) {
      this.error.set(this.message(e));
      return false;
    } finally {
      this.busy.set(false);
    }
  }
  protected async adjust() {
    if (await this.run(() => api.hr.adjustLeave(this.employeeId()!, { days: this.add()!, reason: this.why().trim() }), 'hr.time.adjusted')) {
      this.add.set(null);
      this.why.set('');
      this.registry.invalidate('employee');
    }
  }
  protected async ownDays() {
    if (await this.run(() => api.hr.setLeaveDays(this.employeeId()!, this.own() || null), 'hr.time.adjusted')) this.registry.invalidate('employee');
  }
  protected async takeBack(r: LeaveItem) {
    if (await this.confirm.ask({ title: this.i.t('hr.time.cancelTitle'), body: `${this.i.t(`hr.time.kind.${r.kind}`)}, ${this.dates(r)}`, confirm: this.i.t('hr.time.cancel') })) await this.run(() => api.hr.cancelLeave(r.id), 'hr.time.cancelled');
  }
  protected paper(r: LeaveItem, e: Event) {
    const box = e.target as HTMLInputElement;
    const file = box.files?.[0];
    box.value = '';
    if (file) void this.run(() => api.hr.addLeavePaper(r.id, file, file.name), 'hr.time.paperSaved');
  }
  protected openPaper(r: LeaveItem) {
    void this.run(async () => {
      const { url } = await (this.employeeId() ? api.hr.leavePaperUrl(r.id) : api.hr.myLeavePaperUrl(r.id));
      window.open(url, '_blank', 'noopener');
    }, '');
  }
}

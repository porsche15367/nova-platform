import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { dayAfter, fmtEgp, LEAVING_KINDS, LEAVING_LAW, type EmployeeDetail, type EmployeeMoves, type LeaveStepItem, type LeavingKind } from '@nova/shared';
import { api } from '../../core/api';
import { dayOf, today } from '../../core/hr';
import { I18n } from '../../core/i18n';
import { saver } from '../../core/run';
import { Session } from '../../core/session';
import { Confirm } from '../../ui/confirm';
import { Icon } from '../../ui/icons';
import { Select, type SelectOption } from '../../ui/select';
import { Notice, PanelTitle } from '../../ui/ui';

/** What is left to close when someone leaves, one line each. */
@Component({
  selector: 'nv-leave-steps',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon],
  host: { class: 'block' },
  template: `
    <ul class="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(230px,1fr))] gap-x-6 gap-y-2 p-0">
      @for (s of steps(); track s.step) {
        <li class="flex items-start gap-2 text-sm">
          <nv-icon [name]="s.done ? 'check' : 'clock'" class="shrink-0" [class]="s.done ? 'text-positive' : 'text-clock-ink'" />
          <span>{{ i.t('hr.moves.step.' + s.step) }}@if (!s.done) {<span class="block text-[13px] text-ink-muted">{{ left(s) }}</span>}</span>
        </li>
      }
    </ul>
  `,
})
export class LeaveSteps {
  protected readonly i = inject(I18n);
  readonly steps = input.required<LeaveStepItem[]>();
  protected readonly left = (s: LeaveStepItem) => this.i.t(`hr.moves.left.${s.step}`, { n: s.n, amount: fmtEgp(s.n), days: s.n / 100 });
}

/** HR enters a last day: today, already gone, or months ahead. */
@Component({
  selector: 'nv-leaving-form',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, Notice, Select],
  host: { class: 'panel block' },
  template: `
    <form class="flex flex-col gap-4 p-5" animate.enter="nv-enter" (ngSubmit)="save()">
      <h2 class="m-0 text-lg font-semibold">{{ i.t('hr.moves.startTitle', { name: name() }) }}</h2>
      <div class="flex flex-wrap gap-3">
        <label class="field flex-[1_1_200px]">{{ i.t('hr.moves.why') }}<nv-select name="kind" [placeholder]="i.t('admin.choose')" [options]="kinds" [(ngModel)]="kind" /></label>
        <label class="field flex-[1_1_160px]">{{ i.t('hr.moves.day') }}<input class="input" name="day" type="date" required [min]="from() ?? ''" [(ngModel)]="day" /></label>
        <label class="field flex-[3_1_260px]">{{ i.t('hr.moves.reason') }}<input class="input" name="reason" maxlength="300" dir="auto" [(ngModel)]="reason" /></label>
      </div>
      @if (kind() === 'DISMISSAL') {
        <nv-notice tone="warn">{{ i.t('hr.moves.dismissal') }}</nv-notice>
      }
      <p class="m-0 text-[13px] text-ink-muted">{{ i.t('hr.moves.tell') }}</p>
      @if (saving.error(); as x) {
        <nv-notice tone="error">{{ x }}</nv-notice>
      }
      <div class="flex flex-wrap gap-2">
        <button type="submit" class="btn btn-primary" [disabled]="saving.busy() || !kind() || !day() || reason().trim().length < 2">{{ i.t('hr.moves.startSave') }}</button>
        <button type="button" class="btn btn-ghost" (click)="closed.emit()">{{ i.t('common.cancel') }}</button>
      </div>
    </form>
  `,
})
export class LeavingForm {
  protected readonly i = inject(I18n);
  readonly employeeId = input.required<string>();
  readonly name = input.required<string>();
  /** The day they started. */
  readonly from = input<string | null>(null);
  readonly closed = output<void>();
  readonly saved = output<void>();
  protected readonly saving = saver();
  protected readonly kinds: SelectOption[] = LEAVING_KINDS.map((k) => ({ value: k, label: this.i.t(`hr.moves.kind.${k}`) }));
  protected readonly kind = signal<LeavingKind | ''>('');
  protected readonly day = signal(today());
  protected readonly reason = signal('');
  protected async save() {
    const kind = this.kind();
    if (kind && (await this.saving.run(() => api.hr.startLeaving(this.employeeId(), { kind, lastDay: this.day(), reason: this.reason().trim() }), this.i.t('hr.moves.started1')))) this.saved.emit();
  }
}

/** Someone on their way out: answer the resignation, follow what is left, and close the file. */
@Component({
  selector: 'nv-leaving-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, LeaveSteps, Notice, PanelTitle],
  host: { class: 'panel block' },
  template: `
    @let l = leaving();
    <nv-panel-title>{{ i.t('hr.moves.startTitle', { name: e().name }) }}<span aside class="chip" [class]="l.status === 'ASKED' ? 'bg-clock-soft! text-clock-ink!' : ''">{{ i.t('hr.moves.status.' + l.status) }}</span></nv-panel-title>
    <div class="flex flex-col gap-4 px-5 py-4">
      <div>
        <div class="text-lg font-semibold">{{ i.t('hr.moves.lastDay', { day: day(l.lastDay) }) }}</div>
        <div class="text-ink-muted">{{ i.t('hr.moves.kind.' + l.kind) }} · <bdi>{{ l.reason }}</bdi></div>
        <div class="text-[13px] text-ink-muted"><bdi>{{ l.askedBy.name }}</bdi> · {{ i.dt(l.askedAt) }}</div>
      </div>
      @if (l.kind === 'RESIGNATION' && l.status !== 'DONE' && !stamped()) {
        <p class="m-0 text-[13px]">{{ i.t('hr.moves.paper') }}</p>
      }
      @if (l.status === 'ASKED') {
        <nv-notice tone="warn">{{ i.t('hr.moves.autoAccept', { day: day(answerBy()) }) }}</nv-notice>
        @if (editable()) {
          <div class="flex flex-wrap items-end gap-2">
            <label class="field w-44 max-sm:w-full">{{ i.t('hr.moves.day') }}<input class="input" type="date" [min]="now" [value]="last() || l.lastDay" (input)="last.set($any($event.target).value)" /></label>
            <button type="button" class="btn btn-primary" [disabled]="saving.busy()" (click)="answer(true)">{{ i.t('hr.moves.accept') }}</button>
            <button type="button" class="btn btn-secondary" [disabled]="saving.busy()" (click)="answer(false)">{{ i.t('hr.moves.refuse') }}</button>
          </div>
        }
      } @else {
        @if (l.withdrawUntil; as x) {
          <p class="m-0 text-[13px] text-ink-muted">{{ i.t('hr.moves.withdrawUntil', { day: day(x) }) }}</p>
        }
        <nv-leave-steps [steps]="l.steps" />
        <a class="link self-start text-[13px] font-semibold" routerLink="/hiring" [queryParams]="{ job: e().jobTitle, place: e().places[0]?.unit, reason: i.t('hr.hiring.replaceReason', { name: e().name }) }">{{ i.t('hr.hiring.replace') }}</a>
      }
      @if (saving.error(); as x) {
        <nv-notice tone="error">{{ x }}</nv-notice>
      }
      @if (l.status === 'ACCEPTED' && editable()) {
        <div class="flex flex-wrap items-center gap-2">
          @if (l.lastDay <= now) {
            <button type="button" class="btn btn-danger" [disabled]="saving.busy() || loginOn()" (click)="finish()">{{ i.t('hr.moves.finish') }}</button>
          }
          <button type="button" class="btn btn-ghost" [disabled]="saving.busy()" (click)="undo()">{{ i.t('hr.moves.undo') }}</button>
          @if (l.lastDay <= now && loginOn()) {
            <span class="flex-[1_1_260px] text-[13px] text-ink-muted">{{ i.t('hr.moves.finishHint') }}@if (s.has('CEO')) { <a class="link" routerLink="/admin/people">{{ i.t('nav.admin') }}</a>}</span>
          }
        </div>
      }
    </div>
  `,
})
export class LeavingPanel {
  protected readonly i = inject(I18n);
  protected readonly s = inject(Session);
  private readonly confirm = inject(Confirm);
  readonly e = input.required<EmployeeDetail>();
  readonly leaving = input.required<NonNullable<EmployeeMoves['leaving']>>();
  readonly editable = input(false);
  readonly changed = output<void>();
  protected readonly saving = saver();
  protected readonly now = today();
  protected readonly last = signal('');
  protected readonly day = (d: string) => dayOf(this.i, d);
  protected readonly stamped = computed(() => this.e().documents.some((d) => d.kind === 'RESIGNATION'));
  protected readonly loginOn = computed(() => this.leaving().steps.some((x) => x.step === 'LOGIN' && !x.done));
  protected readonly answerBy = computed(() => dayAfter(today(new Date(this.leaving().askedAt)), LEAVING_LAW.answerDays));

  private async run(fn: () => Promise<unknown>, ok: string) {
    if (await this.saving.run(fn, ok)) this.changed.emit();
  }
  protected async answer(approve: boolean) {
    const note = approve ? undefined : await this.confirm.askReason({ title: this.i.t('hr.moves.refuseTitle'), reasonLabel: this.i.t('hr.moves.refuseWhy'), confirm: this.i.t('hr.moves.refuse') });
    if (note === null) return;
    await this.run(() => api.hr.decideLeaving(this.e().id, { approve, note, lastDay: (approve && this.last()) || undefined }), this.i.t('hr.moves.answered'));
  }
  protected async undo() {
    const name = this.e().name;
    const ok = await this.confirm.ask({ title: this.i.t('hr.moves.undoTitle', { name }), body: this.i.t('hr.moves.undoBody'), confirm: this.i.t('hr.moves.undo') });
    if (ok) await this.run(() => api.hr.cancelLeaving(this.e().id), this.i.t('hr.moves.undone'));
  }
  protected async finish() {
    const name = this.e().name;
    const l = this.leaving();
    const ok = await this.confirm.ask({ title: this.i.t('hr.moves.finishTitle', { name }), body: this.i.t('hr.moves.finishBody', { day: this.day(l.lastDay) }), confirm: this.i.t('hr.moves.finish'), danger: true });
    if (ok) await this.run(() => api.hr.leave(this.e().id, { day: l.lastDay, reason: l.reason, kind: l.kind }), this.i.t('hr.leaveDone', { name }));
  }
}

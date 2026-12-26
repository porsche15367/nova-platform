import { ChangeDetectionStrategy, Component, inject, input, linkedSignal, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import type { EmployeeMoves } from '@nova/shared';
import { api } from '../../core/api';
import { dayOf, today } from '../../core/hr';
import { I18n } from '../../core/i18n';
import { saver } from '../../core/run';
import { Confirm } from '../../ui/confirm';
import { Notice, PanelTitle } from '../../ui/ui';

/** An employee resigns, follows the answer, and can take it back while the law allows. */
@Component({
  selector: 'nv-resign-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, Notice, PanelTitle],
  host: { class: 'panel block' },
  template: `
    @let l = m().leaving;
    <nv-panel-title>{{ i.t('hr.moves.resign') }}@if (l) {<span aside class="chip">{{ i.t('hr.moves.status.' + l.status) }}</span>}</nv-panel-title>
    <div class="flex flex-col items-start gap-3 px-5 py-4">
      @if (l && (l.status === 'ASKED' || l.status === 'ACCEPTED')) {
        <div class="font-semibold">{{ i.t('hr.moves.youLeave', { day: day(l.lastDay) }) }}</div>
        <div class="text-[13px] text-ink-muted"><bdi>{{ l.reason }}</bdi></div>
        @if (l.kind === 'RESIGNATION') {
          <p class="m-0 text-[13px]">{{ i.t('hr.moves.resignPaper') }}</p>
        }
        @if (l.withdrawUntil; as x) {
          <div class="text-[13px] text-ink-muted">{{ i.t('hr.moves.until', { day: day(x) }) }}</div>
          <button type="button" class="btn btn-secondary btn-sm" [disabled]="saving.busy()" (click)="takeBack()">{{ i.t('hr.moves.takeBack') }}</button>
        }
      } @else {
        @if (l?.status === 'REFUSED' && l?.note) {
          <div class="text-[13px] text-ink-muted"><bdi>{{ l?.note }}</bdi></div>
        }
        @if (open()) {
          <form class="flex w-full flex-col gap-3" animate.enter="nv-enter" (ngSubmit)="send()">
            <p class="m-0 text-[13px] text-ink-muted">{{ i.t(m().noticeUntil > now ? 'hr.moves.resignHint' : 'hr.moves.resignFixed', { day: day(m().noticeUntil) }) }}</p>
            <div class="flex flex-wrap gap-3">
              <label class="field flex-[1_1_150px]">{{ i.t('hr.moves.day') }}<input class="input" name="day" type="date" required [min]="now" [(ngModel)]="last" /></label>
              <label class="field flex-[2_1_220px]">{{ i.t('hr.moves.reason') }}<input class="input" name="reason" maxlength="300" dir="auto" [(ngModel)]="reason" /></label>
            </div>
            <p class="m-0 text-[13px]">{{ i.t('hr.moves.resignPaper') }}</p>
            <div class="flex flex-wrap gap-2">
              <button type="submit" class="btn btn-primary btn-sm" [disabled]="saving.busy() || !last() || reason().trim().length < 2">{{ i.t('hr.moves.resignSend') }}</button>
              <button type="button" class="btn btn-ghost btn-sm" (click)="open.set(false)">{{ i.t('common.cancel') }}</button>
            </div>
          </form>
        } @else {
          <button type="button" class="btn btn-ghost btn-sm" (click)="open.set(true)">{{ i.t('hr.moves.resignStart') }}</button>
        }
      }
      @if (saving.error(); as x) {
        <nv-notice tone="error">{{ x }}</nv-notice>
      }
    </div>
  `,
})
export class ResignPanel {
  protected readonly i = inject(I18n);
  private readonly confirm = inject(Confirm);
  readonly m = input.required<EmployeeMoves>();
  readonly changed = output<void>();
  protected readonly saving = saver();
  protected readonly now = today();
  protected readonly open = signal(false);
  protected readonly last = linkedSignal(() => this.m().noticeUntil);
  protected readonly reason = signal('');
  protected readonly day = (d: string) => dayOf(this.i, d);

  protected async send() {
    if (!(await this.confirm.ask({ title: this.i.t('hr.moves.resignTitle'), body: this.i.t('hr.moves.resignBody'), confirm: this.i.t('hr.moves.resignSend'), danger: true }))) return;
    if (await this.saving.run(() => api.hr.resign({ lastDay: this.last(), reason: this.reason().trim() }), this.i.t('hr.moves.resigned'))) {
      this.open.set(false);
      this.reason.set('');
      this.changed.emit();
    }
  }
  protected async takeBack() {
    if (await this.saving.run(() => api.hr.withdrawResignation(), this.i.t('hr.moves.takenBack'))) this.changed.emit();
  }
}

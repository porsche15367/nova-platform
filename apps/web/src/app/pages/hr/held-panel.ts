import { ChangeDetectionStrategy, Component, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import type { HeldItem } from '@nova/shared';
import { api } from '../../core/api';
import { dayOf, today } from '../../core/hr';
import { I18n } from '../../core/i18n';
import { saver } from '../../core/run';
import { Confirm } from '../../ui/confirm';
import { Notice, PanelTitle } from '../../ui/ui';

/** Company equipment someone holds. HR hands it over and takes it back; without `employeeId` it is your own, to confirm. */
@Component({
  selector: 'nv-held-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, Notice, PanelTitle],
  host: { class: 'panel block' },
  template: `
    <nv-panel-title>{{ i.t(employeeId() ? 'hr.moves.held' : 'hr.moves.mineHeld') }}
      @if (employeeId() && canGive() && !giving()) {
        <button aside type="button" class="btn btn-secondary btn-sm" (click)="giving.set(true)">{{ i.t('hr.moves.give') }}</button>
      }
    </nv-panel-title>
    @if (giving()) {
      <form class="flex flex-col gap-3 border-b border-line px-5 py-4" animate.enter="nv-enter" (ngSubmit)="give()">
        <div class="flex flex-wrap gap-3">
          <label class="field flex-[1_1_180px]">{{ i.t('hr.moves.heldName') }}<input class="input" name="name" maxlength="120" dir="auto" [placeholder]="i.t('hr.moves.heldNamePlace')" [(ngModel)]="name" /></label>
          <label class="field flex-[1_1_150px]">{{ i.t('hr.moves.heldDetails') }}<input class="input" name="details" maxlength="300" dir="auto" [(ngModel)]="details" /></label>
          <label class="field flex-[1_1_150px]">{{ i.t('hr.moves.heldOn') }}<input class="input" name="on" type="date" [max]="now" [(ngModel)]="on" /></label>
        </div>
        <div class="flex gap-2">
          <button type="submit" class="btn btn-primary btn-sm" [disabled]="saving.busy() || name().trim().length < 2 || !on()">{{ i.t('hr.moves.heldSave') }}</button>
          <button type="button" class="btn btn-ghost btn-sm" (click)="giving.set(false)">{{ i.t('common.cancel') }}</button>
        </div>
      </form>
    }
    @if (saving.error(); as x) {
      <nv-notice tone="error" class="m-4">{{ x }}</nv-notice>
    }
    <ul class="m-0 list-none p-0">
      @for (h of items(); track h.id) {
        <li class="flex flex-wrap items-center gap-3 border-b border-line px-5 py-3 last:border-b-0">
          <span class="min-w-0 flex-[1_1_180px]" [class.text-ink-muted]="h.returnedOn">
            <span class="block font-semibold"><bdi>{{ h.name }}</bdi>@if (h.details) {<span class="font-normal text-ink-muted"> · <bdi>{{ h.details }}</bdi></span>}</span>
            <span class="block text-[13px] text-ink-muted">{{ h.returnedOn ? i.t('hr.moves.backOn', { day: day(h.returnedOn) }) : i.t('hr.moves.gave', { day: day(h.givenOn) }) }}@if (h.returnNote) { · <bdi>{{ h.returnNote }}</bdi>}</span>
          </span>
          @if (!h.returnedOn) {
            @if (h.confirmedAt) {
              <span class="chip bg-positive-soft! text-positive!">{{ i.t('hr.moves.confirmed') }}</span>
            } @else if (employeeId()) {
              <span class="chip bg-clock-soft! text-clock-ink!">{{ i.t('hr.moves.notConfirmed') }}</span>
            } @else {
              <button type="button" class="btn btn-primary btn-sm" [disabled]="saving.busy()" (click)="confirmIt(h)">{{ i.t('hr.moves.confirm') }}</button>
            }
            @if (employeeId() && editable()) {
              <button type="button" class="btn btn-ghost btn-sm" [disabled]="saving.busy()" (click)="back(h)">{{ i.t('hr.moves.back') }}</button>
            }
          }
        </li>
      } @empty {
        <li class="px-5 py-4 text-ink-muted">{{ i.t('hr.moves.noHeld') }}</li>
      }
    </ul>
  `,
})
export class HeldPanel {
  protected readonly i = inject(I18n);
  private readonly confirm = inject(Confirm);
  readonly items = input.required<HeldItem[]>();
  readonly employeeId = input<string>();
  readonly canGive = input(false);
  /** Nobody takes back their own equipment. */
  readonly editable = input(false);
  readonly changed = output<void>();
  protected readonly saving = saver();
  protected readonly now = today();
  protected readonly giving = signal(false);
  protected readonly name = signal('');
  protected readonly details = signal('');
  protected readonly on = signal(this.now);
  protected readonly day = (d: string) => dayOf(this.i, d);

  protected async give() {
    const id = this.employeeId()!;
    if (!(await this.saving.run(() => api.hr.giveProperty(id, { name: this.name().trim(), details: this.details(), givenOn: this.on() }), this.i.t('hr.moves.heldSaved')))) return;
    this.giving.set(false);
    this.name.set('');
    this.details.set('');
    this.changed.emit();
  }
  protected async confirmIt(h: HeldItem) {
    if (await this.saving.run(() => api.hr.confirmProperty(h.id), this.i.t('hr.moves.confirmed'))) this.changed.emit();
  }
  protected async back(h: HeldItem) {
    const note = await this.confirm.askReason({ title: this.i.t('hr.moves.backTitle', { name: h.name }), reasonLabel: this.i.t('hr.moves.backNote'), confirm: this.i.t('hr.moves.back') });
    if (note && (await this.saving.run(() => api.hr.propertyBack(h.id, { day: today(), note }), this.i.t('hr.moves.backDone')))) this.changed.emit();
  }
}

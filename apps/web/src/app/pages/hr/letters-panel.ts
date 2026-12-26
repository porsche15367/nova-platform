import { ChangeDetectionStrategy, Component, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { LETTER_KINDS, type LetterInput, type LetterItem, type LetterKind } from '@nova/shared';
import { api } from '../../core/api';
import { dayOf } from '../../core/hr';
import { I18n } from '../../core/i18n';
import { saver } from '../../core/run';
import { Select, type SelectOption } from '../../ui/select';
import { Notice, PanelTitle } from '../../ui/ui';

/** Letters from HR. An employee asks for one; with `employeeId`, HR opens those asked for and writes others. */
@Component({
  selector: 'nv-letters-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, RouterLink, Notice, PanelTitle, Select],
  host: { class: 'panel block' },
  template: `
    <nv-panel-title>{{ i.t('hr.moves.letters') }}
      @if (!asking() && (!employeeId() || editable())) {
        <button aside type="button" class="btn btn-secondary btn-sm" (click)="asking.set(true)">{{ i.t(employeeId() ? 'hr.moves.make' : 'hr.moves.ask') }}</button>
      }
    </nv-panel-title>
    @if (asking()) {
      <form class="flex flex-col gap-3 border-b border-line px-5 py-4" animate.enter="nv-enter" (ngSubmit)="send()">
        <div class="flex flex-wrap gap-3">
          <label class="field flex-[2_1_180px]">{{ i.t('hr.moves.letterKind') }}<nv-select name="kind" [options]="kinds" [(ngModel)]="kind" /></label>
          <label class="field flex-[1_1_120px]">{{ i.t('hr.moves.language') }}<nv-select name="language" [options]="languages" [(ngModel)]="language" /></label>
          <label class="field flex-[2_1_180px]">{{ i.t('hr.moves.to') }}<input class="input" name="to" maxlength="300" dir="auto" [placeholder]="i.t('hr.moves.toPlace')" [(ngModel)]="to" /></label>
        </div>
        <div class="flex gap-2">
          <button type="submit" class="btn btn-primary btn-sm" [disabled]="saving.busy()">{{ i.t(employeeId() ? 'hr.moves.make' : 'hr.moves.send') }}</button>
          <button type="button" class="btn btn-ghost btn-sm" (click)="asking.set(false)">{{ i.t('common.cancel') }}</button>
        </div>
      </form>
    }
    @if (saving.error(); as x) {
      <nv-notice tone="error" class="m-4">{{ x }}</nv-notice>
    }
    <ul class="m-0 max-h-[320px] list-none overflow-y-auto p-0">
      @for (l of items(); track l.id) {
        <li class="flex flex-wrap items-center gap-3 border-b border-line px-5 py-3 last:border-b-0">
          <span class="min-w-0 flex-[1_1_180px]">
            <span class="block font-semibold">{{ i.t('hr.moves.letter.' + l.kind) }}</span>
            <span class="block text-[13px] text-ink-muted">@if (l.addressedTo) {<bdi>{{ l.addressedTo }}</bdi> · }{{ i.dt(l.askedAt) }}</span>
            <span class="block text-[13px]" [class]="l.status === 'READY' ? 'font-semibold text-positive' : 'text-ink-muted'">{{ i.t('hr.moves.letterStatus.' + l.status) }}@if (l.status === 'ASKED') {, {{ i.t('hr.moves.due', { day: day(l.dueOn) }) }}}@if (l.note) {: <bdi>{{ l.note }}</bdi>}</span>
          </span>
          @if (employeeId()) {
            @if (l.status === 'ASKED' || l.status === 'READY') {
              <a class="btn btn-secondary btn-sm" [routerLink]="['/moves/letters', l.id]">{{ i.t('hr.open') }}</a>
            }
          } @else if (l.status === 'ASKED') {
            <button type="button" class="btn btn-ghost btn-sm" [disabled]="saving.busy()" (click)="cancel(l)">{{ i.t('hr.moves.cancel') }}</button>
          }
        </li>
      } @empty {
        <li class="px-5 py-4 text-ink-muted">{{ i.t('hr.moves.noOwnLetters') }}</li>
      }
    </ul>
  `,
})
export class LettersPanel {
  protected readonly i = inject(I18n);
  private readonly router = inject(Router);
  readonly items = input.required<LetterItem[]>();
  readonly employeeId = input<string>();
  readonly editable = input(false);
  readonly changed = output<void>();
  protected readonly saving = saver();
  protected readonly asking = signal(false);
  protected readonly kinds: SelectOption[] = LETTER_KINDS.map((k) => ({ value: k, label: this.i.t(`hr.moves.letter.${k}`) }));
  protected readonly languages: SelectOption[] = [
    { value: 'ar', label: 'العربية' },
    { value: 'en', label: 'English' },
  ];
  protected readonly kind = signal<LetterKind>('EMPLOYMENT');
  protected readonly language = signal<LetterInput['language']>(this.i.locale);
  protected readonly to = signal('');
  protected readonly day = (d: string) => dayOf(this.i, d);

  protected async send() {
    const b: LetterInput = { kind: this.kind(), language: this.language(), addressedTo: this.to() };
    const id = this.employeeId();
    if (id) {
      // HR prints it right away.
      let made = '';
      if (await this.saving.run(async () => (made = (await api.hr.writeLetter(id, b)).id), this.i.t('hr.saved'))) await this.router.navigate(['/moves/letters', made]);
      return;
    }
    if (!(await this.saving.run(() => api.hr.askLetter(b), this.i.t('hr.moves.letterAsked')))) return;
    this.asking.set(false);
    this.to.set('');
    this.changed.emit();
  }
  protected async cancel(l: LetterItem) {
    if (await this.saving.run(() => api.hr.cancelLetter(l.id), this.i.t('hr.moves.cancelled'))) this.changed.emit();
  }
}

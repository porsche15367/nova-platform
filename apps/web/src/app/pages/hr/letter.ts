import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { api, query, QueryRegistry } from '../../core/api';
import { hrMessage } from '../../core/hr';
import { I18n } from '../../core/i18n';
import { letterGaps, letterText } from '../../core/letter';
import { saver } from '../../core/run';
import { Session } from '../../core/session';
import { Confirm } from '../../ui/confirm';
import { Icon } from '../../ui/icons';
import { Empty, Notice } from '../../ui/ui';

/** A letter written from the employee's file, in the language it was asked for, ready to print, sign and stamp. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, Empty, Icon, Notice],
  host: { class: 'contents' },
  template: `
    @if (q.data(); as l) {
      <div class="flex flex-wrap items-center gap-3">
        <a [routerLink]="['/employees', l.employeeId]" class="grid h-11 w-11 place-items-center rounded-lg text-ink hover:bg-sunken" [attr.aria-label]="i.t('common.back')"><nv-icon name="arrow-left" /></a>
        <div class="min-w-0 flex-[1_1_220px]">
          <h1 class="m-0 text-2xl leading-8 font-semibold">{{ i.t('hr.moves.letter.' + l.kind) }}</h1>
          <p class="m-0 text-ink-muted"><bdi>{{ l.name }}</bdi> · {{ i.t('hr.moves.letterStatus.' + l.status) }}</p>
        </div>
        <button type="button" class="btn btn-secondary" [disabled]="gaps().length > 0" (click)="print()">{{ i.t('hr.moves.print') }}</button>
        @if (l.status === 'ASKED' && l.employeeId !== s.me()?.id) {
          <button type="button" class="btn btn-primary" [disabled]="saving.busy() || gaps().length > 0" (click)="answer(true)">{{ i.t('hr.moves.ready') }}</button>
          <button type="button" class="btn btn-ghost" [disabled]="saving.busy()" (click)="answer(false)">{{ i.t('hr.moves.notWritten') }}</button>
        }
      </div>
      @if (gaps().length) {
        <nv-notice tone="warn">{{ i.t('hr.moves.missing', { list: missing() }) }}</nv-notice>
      } @else {
        <p class="m-0 text-ink-muted">{{ i.t('hr.moves.printHint') }}</p>
      }
      @if (saving.error(); as x) {
        <nv-notice tone="error">{{ x }}</nv-notice>
      }
      @if (text(); as t) {
        <article class="nv-print panel mx-auto w-full max-w-[720px] px-12 py-14 text-base leading-8 max-sm:px-5 max-sm:py-8 print:border-0 print:bg-white print:pt-40 print:text-black print:shadow-none" [dir]="l.language === 'ar' ? 'rtl' : 'ltr'" [lang]="l.language">
          <p class="m-0">{{ t.date }}</p>
          <p class="mt-6 mb-0 font-semibold">{{ t.to }}</p>
          <h2 class="my-8 text-center text-xl font-semibold">{{ t.title }}</h2>
          @for (p of t.body; track $index) {
            <p class="mt-0 mb-4">{{ p }}</p>
          }
          <div class="mt-12"><b><bdi>{{ l.company }}</bdi></b><br />{{ t.sign }}</div>
        </article>
      }
    } @else if (q.error()) {
      <nv-notice tone="error">{{ message(q.error()) }}</nv-notice>
    } @else {
      <nv-empty>{{ i.t('common.loading') }}</nv-empty>
    }
  `,
})
export class LetterPage {
  protected readonly i = inject(I18n);
  protected readonly s = inject(Session);
  private readonly confirm = inject(Confirm);
  private readonly registry = inject(QueryRegistry);
  readonly id = input.required<string>();
  protected readonly q = query(() => ['letter', this.id()], () => api.hr.letter(this.id()));
  protected readonly saving = saver();
  protected readonly message = (e: unknown) => hrMessage(this.i, e);
  protected readonly gaps = computed(() => (this.q.data() ? letterGaps(this.q.data()!) : []));
  protected readonly missing = computed(() => this.gaps().map((g) => this.i.t(g === 'salary' ? 'hr.salary' : g === 'leftOn' ? 'hr.moves.day' : `hr.f.${g}`)).join(this.i.locale === 'ar' ? '، ' : ', '));
  protected readonly text = computed(() => (this.q.data() ? letterText(this.q.data()!) : null));

  protected print() {
    window.print();
  }
  protected async answer(ready: boolean) {
    const note = ready ? undefined : await this.confirm.askReason({ title: this.i.t('hr.moves.notWrittenTitle'), reasonLabel: this.i.t('hr.moves.refuseWhy'), confirm: this.i.t('hr.moves.notWritten') });
    if (note === null) return;
    if (await this.saving.run(() => api.hr.answerLetter(this.id(), { ready, note }), this.i.t(ready ? 'hr.moves.readyDone' : 'hr.moves.answered'))) {
      await this.q.reload();
      this.registry.invalidate('moves', 'moves-of', 'employee');
    }
  }
}

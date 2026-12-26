import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { VERDICTS, type OwnInterview, type Verdict } from '@nova/shared';
import { api, query } from '../../core/api';
import { verdictChip } from '../../core/hiring';
import { hrMessage } from '../../core/hr';
import { I18n } from '../../core/i18n';
import { saver } from '../../core/run';
import { Notice, PanelTitle } from '../../ui/ui';

/** Interviews you hold: when and where, the CV, and what you thought. Nothing when there are none. */
@Component({
  selector: 'nv-own-interviews',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, Notice, PanelTitle],
  host: { class: 'block empty:hidden' },
  template: `
    @if (list().length) {
      <section class="panel">
        <nv-panel-title>{{ i.t('hr.hiring.mine') }}</nv-panel-title>
        @if (saving.error(); as x) {
          <nv-notice tone="error" class="m-4">{{ x }}</nv-notice>
        }
        <ul class="m-0 list-none p-0">
          @for (x of list(); track x.id) {
            <li class="flex flex-wrap items-center gap-3 border-b border-line px-5 py-3 last:border-b-0">
              <span class="min-w-0 flex-[1_1_200px]">
                <span class="block font-semibold"><bdi>{{ x.name }}</bdi> <span class="font-normal text-ink-muted">· <bdi>{{ x.title }}</bdi></span></span>
                <span class="block text-[13px] text-ink-muted">{{ i.t('hr.hiring.nextAt', { at: i.dt(x.at), place: x.place }) }}</span>
              </span>
              @if (x.hasCv) {
                <button type="button" class="btn btn-ghost btn-sm" (click)="cv(x)">{{ i.t('hr.hiring.openCv') }}</button>
              }
              @if (x.verdict) {
                <span class="chip" [class]="chip(x.verdict)">{{ i.t('hr.hiring.verdict.' + x.verdict) }}</span>
              } @else if (past(x)) {
                <form class="flex w-full flex-col gap-3" (ngSubmit)="send(x)">
                  <fieldset class="m-0 flex flex-wrap gap-2 border-0 p-0">
                    <legend class="mb-2 p-0 text-sm font-medium">{{ i.t('hr.hiring.answer') }}</legend>
                    @for (v of verdicts; track v) {
                      <button type="button" class="btn btn-sm" [class]="picked()[x.id] === v ? 'btn-primary' : 'btn-secondary'" [attr.aria-pressed]="picked()[x.id] === v" (click)="pick(x.id, v)">{{ i.t('hr.hiring.verdict.' + v) }}</button>
                    }
                  </fieldset>
                  <label class="field">{{ i.t('hr.hiring.answerWhy') }}<textarea class="input min-h-20" [name]="'why' + x.id" maxlength="1000" dir="auto" [ngModel]="why()[x.id]" (ngModelChange)="write(x.id, $event)"></textarea></label>
                  <button type="submit" class="btn btn-primary btn-sm self-start" [disabled]="saving.busy() || !picked()[x.id] || (why()[x.id] ?? '').trim().length < 2">{{ i.t('hr.hiring.answerSend') }}</button>
                </form>
              }
            </li>
          }
        </ul>
      </section>
    }
  `,
})
export class OwnInterviews {
  protected readonly i = inject(I18n);
  private readonly q = query(() => ['own-hiring'], () => api.hr.myHiring());
  protected readonly list = computed(() => this.q.data()?.interviews ?? []);
  protected readonly saving = saver();
  protected readonly verdicts = VERDICTS;
  protected readonly chip = verdictChip;
  protected readonly picked = signal<Record<string, Verdict>>({});
  protected readonly why = signal<Record<string, string>>({});
  protected readonly past = (x: OwnInterview) => new Date(x.at) < new Date();

  protected pick(id: string, v: Verdict) {
    this.picked.update((p) => ({ ...p, [id]: v }));
  }
  protected write(id: string, text: string) {
    this.why.update((w) => ({ ...w, [id]: text }));
  }
  protected async send(x: OwnInterview) {
    const verdict = this.picked()[x.id];
    if (verdict && (await this.saving.run(() => api.hr.answerInterview(x.id, { verdict, feedback: this.why()[x.id].trim() }), this.i.t('hr.hiring.answerDone')))) await this.q.reload();
  }
  protected async cv(x: OwnInterview) {
    try {
      window.open((await api.hr.myInterviewCvUrl(x.id)).url, '_blank', 'noopener');
    } catch (e) {
      this.saving.error.set(hrMessage(this.i, e));
    }
  }
}

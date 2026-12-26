import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { Joiner } from '@nova/shared';
import { api, query } from '../../core/api';
import { dayOf, hrMessage, today } from '../../core/hr';
import { I18n } from '../../core/i18n';
import { Empty, Notice, PageHeader, PanelTitle } from '../../ui/ui';
import { LeaveSteps } from './leaving-panel';

/** People coming and going: what new people still need, what is left to close for those leaving, and letters to write. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, Empty, LeaveSteps, Notice, PageHeader, PanelTitle],
  host: { class: 'contents' },
  template: `
    <nv-page-header [title]="i.t('hr.moves.title')" [subtitle]="i.t('hr.moves.subtitle')" />
    @if (q.data(); as m) {
      <section class="panel">
        <nv-panel-title>{{ i.t('hr.moves.leavingList') }}</nv-panel-title>
        <ul class="m-0 list-none p-0">
          @for (x of m.leaving; track x.leaving.id) {
            <li class="flex flex-col gap-3 border-b border-line px-5 py-4 last:border-b-0">
              <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
                <a class="link font-semibold" [routerLink]="['/employees', x.employeeId]"><bdi>{{ x.name }}</bdi></a>
                <span class="chip" [class]="x.leaving.status === 'ASKED' ? 'bg-clock-soft! text-clock-ink!' : ''">{{ i.t('hr.moves.status.' + x.leaving.status) }}</span>
                <span class="flex-1 text-[13px] text-ink-muted">{{ i.t('hr.moves.kind.' + x.leaving.kind) }} · {{ i.t('hr.moves.lastDay', { day: day(x.leaving.lastDay) }) }}</span>
              </div>
              @if (x.leaving.status !== 'ASKED') {
                <nv-leave-steps [steps]="x.steps" />
              }
            </li>
          } @empty {
            <li><nv-empty>{{ i.t('hr.moves.noLeaving') }}</nv-empty></li>
          }
        </ul>
      </section>
      <div class="grid grid-cols-2 items-start gap-6 max-lg:grid-cols-1">
        <section class="panel">
          <nv-panel-title>{{ i.t('hr.moves.joining') }}</nv-panel-title>
          <ul class="m-0 list-none p-0">
            @for (j of m.joining; track j.id) {
              <li class="flex flex-col gap-2 border-b border-line px-5 py-3 last:border-b-0">
                <div><a class="link font-semibold" [routerLink]="['/employees', j.id]"><bdi>{{ j.name }}</bdi></a>@if (j.jobTitle) { · <bdi>{{ j.jobTitle }}</bdi>}<span class="block text-[13px] text-ink-muted">{{ when(j) }}</span></div>
                <div class="flex flex-wrap gap-2">
                  @for (s of j.missing; track s) {
                    <span class="chip bg-clock-soft! text-clock-ink!">{{ i.t('hr.moves.miss.' + s) }}</span>
                  } @empty {
                    <span class="chip bg-positive-soft! text-positive!">{{ i.t('hr.moves.allSet') }}</span>
                  }
                </div>
              </li>
            } @empty {
              <li><nv-empty>{{ i.t('hr.moves.noJoining') }}</nv-empty></li>
            }
          </ul>
        </section>
        <section class="panel">
          <nv-panel-title>{{ i.t('hr.moves.lettersAsked') }}</nv-panel-title>
          <ul class="m-0 list-none p-0">
            @for (l of m.letters; track l.id) {
              <li class="flex flex-wrap items-center gap-3 border-b border-line px-5 py-3 last:border-b-0">
                <span class="min-w-0 flex-[1_1_180px]"><span class="block font-semibold"><bdi>{{ l.name }}</bdi></span><span class="block text-[13px] text-ink-muted">{{ i.t('hr.moves.letter.' + l.kind) }} · <span [class]="l.dueOn < now ? 'font-semibold text-urgent' : ''">{{ i.t('hr.moves.due', { day: day(l.dueOn) }) }}</span></span></span>
                <a class="btn btn-secondary btn-sm" [routerLink]="['/moves/letters', l.id]">{{ i.t('hr.moves.write') }}</a>
              </li>
            } @empty {
              <li><nv-empty>{{ i.t('hr.moves.noLetters') }}</nv-empty></li>
            }
          </ul>
        </section>
      </div>
    } @else if (q.error()) {
      <nv-notice tone="error">{{ message(q.error()) }}</nv-notice>
    } @else {
      <nv-empty>{{ i.t('common.loading') }}</nv-empty>
    }
  `,
})
export class MovesPage {
  protected readonly i = inject(I18n);
  protected readonly q = query(() => ['moves'], () => api.hr.moves());
  protected readonly now = today();
  protected readonly day = (d: string) => dayOf(this.i, d);
  protected readonly message = (e: unknown) => hrMessage(this.i, e);
  protected readonly when = (j: Joiner) => (j.startDate ? this.i.t(j.startDate >= this.now ? 'hr.moves.starts' : 'hr.moves.started', { day: this.day(j.startDate) }) : this.i.t('hr.moves.noStart'));
}

import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { CANDIDATE_SOURCES, parseEgp, phoneKey, type CandidateSource, type Opening } from '@nova/shared';
import { api, query, QueryRegistry } from '../../core/api';
import { openingChip, payRange, stageChip, verdictChip } from '../../core/hiring';
import { hrMessage } from '../../core/hr';
import { I18n } from '../../core/i18n';
import { saver } from '../../core/run';
import { Icon } from '../../ui/icons';
import { Select, type SelectOption } from '../../ui/select';
import { Empty, Notice, PanelTitle } from '../../ui/ui';
import { FilePick } from './file-pick';

/** One job and everyone who applied for it, the ones furthest along first. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, RouterLink, Empty, FilePick, Icon, Notice, PanelTitle, Select],
  host: { class: 'contents' },
  template: `
    @if (q.data(); as o) {
      <div class="flex flex-wrap items-center gap-3">
        <a routerLink="/hiring" class="grid h-11 w-11 place-items-center rounded-lg text-ink hover:bg-sunken" [attr.aria-label]="i.t('common.back')"><nv-icon name="arrow-left" /></a>
        <div class="min-w-0 flex-[1_1_220px]">
          <h1 class="m-0 text-2xl leading-8 font-semibold"><bdi>{{ o.title }}</bdi> <span class="chip align-middle" [class]="chip(o.status)">{{ i.t('hr.hiring.status.' + o.status) }}</span></h1>
          <p class="m-0 text-ink-muted">@if (o.unit) {<bdi>{{ o.unit }}</bdi> · }{{ i.t('hr.hiring.hired', { n: o.stages.HIRED, of: o.wanted }) }}@if (pay(o); as p) { · {{ p }}}</p>
        </div>
        @if (o.status === 'OPEN' && !adding()) {
          <button type="button" class="btn btn-primary" (click)="adding.set(true)">{{ i.t('hr.hiring.add') }}</button>
        }
      </div>
      @if (adding()) {
        <form class="panel flex flex-col gap-4 p-5" animate.enter="nv-enter" (ngSubmit)="add()">
          <div class="grid grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-3">
            <label class="field">{{ i.t('hr.hiring.name') }}<input class="input" name="name" maxlength="120" dir="auto" [(ngModel)]="name" /></label>
            <label class="field">{{ i.t('hr.hiring.phone') }}<input class="input" name="phone" type="tel" maxlength="40" dir="ltr" [(ngModel)]="phone" /></label>
            <label class="field">{{ i.t('hr.hiring.source') }}<nv-select name="source" [placeholder]="i.t('admin.choose')" [options]="sources" [(ngModel)]="source" /></label>
            <label class="field">{{ i.t('hr.hiring.email') }}<input class="input" name="email" type="email" maxlength="200" dir="ltr" [(ngModel)]="email" /></label>
            <label class="field">{{ i.t('hr.hiring.expects') }}<input class="input" name="expects" dir="ltr" inputmode="decimal" [(ngModel)]="expects" /></label>
          </div>
          <nv-file-pick [label]="i.t('hr.hiring.cv')" [(file)]="cv" />
          <div class="flex gap-2">
            <button type="submit" class="btn btn-primary" [disabled]="saving.busy() || !ready()">{{ i.t('hr.hiring.addSave') }}</button>
            <button type="button" class="btn btn-ghost" (click)="adding.set(false)">{{ i.t('common.cancel') }}</button>
          </div>
        </form>
      }
      @if (saving.error(); as x) {
        <nv-notice tone="error">{{ x }}</nv-notice>
      }
      <section class="panel">
        <nv-panel-title>{{ i.t('hr.hiring.candidates') }}</nv-panel-title>
        <ul class="m-0 list-none p-0">
          @for (c of o.candidates; track c.id) {
            <li class="border-b border-line last:border-b-0">
              <a class="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3 text-ink no-underline hover:bg-sunken" [routerLink]="['/hiring/candidates', c.id]">
                <span class="min-w-0 flex-[2_1_220px]"><span class="block font-semibold"><bdi>{{ c.name }}</bdi></span><span class="block text-[13px] text-ink-muted"><bdi dir="ltr">{{ c.phone }}</bdi> · {{ c.referredBy ? i.t('hr.hiring.sentBy', { name: c.referredBy.name }) : i.t('hr.hiring.came.' + c.source) }}</span></span>
                @if (c.interviewAt) {
                  <span class="text-[13px] text-ink-muted">{{ i.dt(c.interviewAt) }}</span>
                }
                @for (v of c.verdicts; track $index) {
                  <span class="chip" [class]="verdict(v)">{{ i.t('hr.hiring.verdict.' + v) }}</span>
                }
                <span class="chip" [class]="stage(c.stage)">{{ i.t('hr.hiring.stage.' + c.stage) }}</span>
              </a>
            </li>
          } @empty {
            <li><nv-empty>{{ i.t('hr.hiring.noCandidates') }}</nv-empty></li>
          }
        </ul>
      </section>
    } @else if (q.error()) {
      <nv-notice tone="error">{{ message(q.error()) }}</nv-notice>
    } @else {
      <nv-empty>{{ i.t('common.loading') }}</nv-empty>
    }
  `,
})
export class HiringJobPage {
  protected readonly i = inject(I18n);
  private readonly router = inject(Router);
  private readonly registry = inject(QueryRegistry);
  readonly id = input.required<string>();
  protected readonly q = query(() => ['hiring-job', this.id()], () => api.hr.hire(this.id()));
  protected readonly saving = saver();
  protected readonly chip = openingChip;
  protected readonly stage = stageChip;
  protected readonly verdict = verdictChip;
  protected readonly pay = (o: Opening) => payRange(this.i, o);
  protected readonly message = (e: unknown) => hrMessage(this.i, e);
  /** Someone an employee sent comes from the employee's own page. */
  protected readonly sources: SelectOption[] = CANDIDATE_SOURCES.filter((s) => s !== 'EMPLOYEE').map((s) => ({ value: s, label: this.i.t(`hr.hiring.came.${s}`) }));
  protected readonly adding = signal(false);
  protected readonly name = signal('');
  protected readonly phone = signal('');
  protected readonly email = signal('');
  protected readonly expects = signal('');
  protected readonly source = signal<CandidateSource | ''>('');
  protected readonly cv = signal<File | null>(null);
  protected readonly ready = computed(() => this.name().trim().length > 1 && phoneKey(this.phone()).length >= 8 && !!this.source() && (!this.expects() || !!parseEgp(this.expects())));

  protected async add() {
    const source = this.source();
    if (!source) return;
    let made = '';
    const b = { name: this.name().trim(), phone: this.phone().trim(), email: this.email().trim(), source, expects: parseEgp(this.expects()) || null };
    if (!(await this.saving.run(async () => (made = (await api.hr.addCandidate(this.id(), b, this.cv())).id), this.i.t('hr.hiring.added')))) return;
    this.registry.invalidate('hiring', 'hiring-job');
    await this.router.navigate(['/hiring/candidates', made]);
  }
}

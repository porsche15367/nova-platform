import { ChangeDetectionStrategy, Component, computed, inject, input, linkedSignal, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { fmtEgp, OPENING_MAX, parseEgp, type Opening } from '@nova/shared';
import { api, query } from '../../core/api';
import { openingChip, payRange, running } from '../../core/hiring';
import { hrMessage } from '../../core/hr';
import { I18n } from '../../core/i18n';
import { saver } from '../../core/run';
import { Session } from '../../core/session';
import { Confirm } from '../../ui/confirm';
import { Select, type SelectOption } from '../../ui/select';
import { Empty, Notice, PageHeader, PanelTitle } from '../../ui/ui';
import { OwnInterviews } from './own-interviews';

/** Jobs the company hires for. HR and the CEO see them all; a manager asks for one and follows their own. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, RouterLink, Empty, Notice, OwnInterviews, PageHeader, PanelTitle, Select],
  host: { class: 'contents' },
  template: `
    <nv-page-header [title]="i.t('hr.hiring.title')" [subtitle]="i.t(hr() ? 'hr.hiring.subtitle' : 'hr.hiring.subtitleManager')">
      @if (!asking()) {
        <button type="button" class="btn btn-primary" (click)="asking.set(true)">{{ i.t(ceo() ? 'hr.hiring.newCeo' : 'hr.hiring.new') }}</button>
      }
    </nv-page-header>
    @if (asking()) {
      <form class="panel flex flex-col gap-4 p-5" animate.enter="nv-enter" (ngSubmit)="ask()">
        <div class="flex flex-wrap gap-3">
          <label class="field flex-[2_1_220px]">{{ i.t('hr.hiring.job') }}<input class="input" name="title" maxlength="120" dir="auto" [(ngModel)]="title" /></label>
          <label class="field flex-[2_1_200px]">{{ i.t('hr.hiring.unit') }}<nv-select name="unit" [options]="units()" [(ngModel)]="unit" /></label>
          <label class="field flex-[1_1_120px]">{{ i.t('hr.hiring.wanted') }}<input class="input" name="wanted" type="number" min="1" [max]="max" [(ngModel)]="wanted" /></label>
        </div>
        <div class="flex flex-wrap gap-3">
          <label class="field flex-[3_1_260px]">{{ i.t('hr.hiring.why') }}<input class="input" name="why" maxlength="500" dir="auto" [(ngModel)]="why" /></label>
          @if (hr()) {
            <label class="field flex-[1_1_140px]">{{ i.t('hr.hiring.from') }}<input class="input" name="from" dir="ltr" inputmode="decimal" [(ngModel)]="from" /></label>
            <label class="field flex-[1_1_140px]">{{ i.t('hr.hiring.to') }}<input class="input" name="to" dir="ltr" inputmode="decimal" [(ngModel)]="to" /></label>
          }
        </div>
        <div class="flex flex-wrap gap-2">
          <button type="submit" class="btn btn-primary" [disabled]="saving.busy() || !ready()">{{ i.t(ceo() ? 'hr.hiring.open' : 'hr.hiring.send') }}</button>
          <button type="button" class="btn btn-ghost" (click)="asking.set(false)">{{ i.t('common.cancel') }}</button>
        </div>
      </form>
    }
    @if (saving.error(); as x) {
      <nv-notice tone="error">{{ x }}</nv-notice>
    }
    @if (q.data(); as b) {
      @if (ceo() && b.offers.length) {
        <section class="panel">
          <nv-panel-title>{{ i.t('hr.hiring.offersWaiting') }}</nv-panel-title>
          <ul class="m-0 list-none p-0">
            @for (o of b.offers; track o.candidateId) {
              <li class="flex flex-wrap items-center gap-3 border-b border-line px-5 py-3 last:border-b-0">
                <span class="min-w-0 flex-[1_1_220px]"><a class="link font-semibold" [routerLink]="['/hiring/candidates', o.candidateId]"><bdi>{{ o.name }}</bdi></a> · <bdi>{{ o.title }}</bdi></span>
                <b class="tabular">{{ i.t('hr.hiring.total', { total: egp(o.salary + o.allowances) }) }}</b>
              </li>
            }
          </ul>
        </section>
      }
      @if (ceo()) {
        <nv-own-interviews />
      }
      <section class="panel">
        <ul class="m-0 list-none p-0">
          @for (o of b.openings; track o.id) {
            <li class="flex flex-wrap items-start gap-x-6 gap-y-3 border-b border-line px-5 py-4 last:border-b-0">
              <div class="min-w-0 flex-[2_1_280px]">
                <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
                  @if (hr()) {
                    <a class="link font-semibold" [routerLink]="['/hiring/jobs', o.id]"><bdi>{{ o.title }}</bdi></a>
                  } @else {
                    <span class="font-semibold"><bdi>{{ o.title }}</bdi></span>
                  }
                  <span class="chip" [class]="chip(o.status)">{{ i.t('hr.hiring.status.' + o.status) }}</span>
                </div>
                <div class="text-[13px] text-ink-muted">@if (o.unit) {<bdi>{{ o.unit }}</bdi> · }<bdi>{{ o.reason }}</bdi></div>
                <div class="text-[13px] text-ink-muted">{{ i.t('hr.hiring.askedBy', { name: o.askedBy.name, at: i.dt(o.askedAt) }) }}</div>
                @if (pay(o); as p) {
                  <div class="tabular text-[13px]">{{ p }}</div>
                }
                @if (o.note) {
                  <div class="text-[13px]"><bdi>{{ o.note }}</bdi></div>
                }
              </div>
              <div class="flex-[1_1_160px] text-sm">
                <div class="font-semibold">{{ i.t('hr.hiring.hired', { n: o.stages.HIRED, of: o.wanted }) }}</div>
                <div class="text-ink-muted">{{ i.t('hr.hiring.running', { n: live(o) }) }}</div>
              </div>
              @if (o.status === 'ASKED' && ceo()) {
                <div class="flex gap-2">
                  <button type="button" class="btn btn-primary btn-sm" [disabled]="saving.busy()" (click)="decide(o, true)">{{ i.t('hr.hiring.approve') }}</button>
                  <button type="button" class="btn btn-secondary btn-sm" [disabled]="saving.busy()" (click)="decide(o, false)">{{ i.t('hr.hiring.refuse') }}</button>
                </div>
              } @else if (o.status === 'ASKED' || o.status === 'OPEN') {
                <button type="button" class="btn btn-ghost btn-sm" [disabled]="saving.busy()" (click)="close(o)">{{ i.t('hr.hiring.close') }}</button>
              }
            </li>
          } @empty {
            <li><nv-empty>{{ i.t('hr.hiring.none') }}</nv-empty></li>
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
export class HiringPage {
  protected readonly i = inject(I18n);
  private readonly s = inject(Session);
  private readonly confirm = inject(Confirm);
  /** From the file of someone leaving: the job to fill again, where, and why. */
  readonly job = input<string>();
  readonly place = input<string>();
  readonly reason = input<string>();
  protected readonly q = query(() => ['hiring'], () => api.hr.hiring());
  protected readonly saving = saver();
  protected readonly ceo = computed(() => this.s.has('CEO'));
  protected readonly hr = computed(() => this.s.has('CEO', 'HR'));
  protected readonly units = computed<SelectOption[]>(() => [{ value: '', label: this.i.t('hr.hiring.anyUnit') }, ...(this.q.data()?.units ?? []).map((u) => ({ value: u.id, label: u.name }))]);
  protected readonly asking = linkedSignal(() => !!this.job());
  protected readonly title = linkedSignal(() => this.job() ?? '');
  protected readonly unit = linkedSignal(() => this.q.data()?.units.find((u) => u.name === this.place())?.id ?? '');
  protected readonly why = linkedSignal(() => this.reason() ?? '');
  protected readonly wanted = signal(1);
  protected readonly from = signal('');
  protected readonly to = signal('');
  protected readonly max = OPENING_MAX;
  protected readonly egp = fmtEgp;
  protected readonly chip = openingChip;
  protected readonly live = running;
  protected readonly pay = (o: Opening) => payRange(this.i, o);
  protected readonly message = (e: unknown) => hrMessage(this.i, e);
  protected readonly ready = computed(() => {
    const [from, to] = [parseEgp(this.from()), parseEgp(this.to())];
    return this.title().trim().length > 1 && this.why().trim().length > 1 && this.wanted() >= 1 && this.wanted() <= OPENING_MAX && (!this.from() || !!from) && (!this.to() || !!to) && (!from || !to || from <= to);
  });

  private async run(fn: () => Promise<unknown>, ok: string) {
    const done = await this.saving.run(fn, this.i.t(ok));
    if (done) await this.q.reload();
    return done;
  }
  protected async ask() {
    const b = { title: this.title().trim(), orgUnitId: this.unit() || null, wanted: this.wanted(), reason: this.why().trim(), salaryFrom: parseEgp(this.from()) || null, salaryTo: parseEgp(this.to()) || null };
    if (!(await this.run(() => api.hr.askHire(b), this.ceo() ? 'hr.hiring.opened' : 'hr.hiring.sent'))) return;
    this.asking.set(false);
    for (const box of [this.title, this.why, this.from, this.to, this.unit]) box.set('');
    this.wanted.set(1);
  }
  protected async decide(o: Opening, approve: boolean) {
    const note = approve ? undefined : await this.confirm.askReason({ title: this.i.t('hr.hiring.refuseTitle'), reasonLabel: this.i.t('hr.hiring.refuseWhy'), confirm: this.i.t('hr.hiring.refuse') });
    if (note !== null) await this.run(() => api.hr.decideHire(o.id, { approve, note }), 'hr.hiring.answered');
  }
  protected async close(o: Opening) {
    const ok = await this.confirm.ask({ title: this.i.t('hr.hiring.closeTitle', { job: o.title }), body: this.i.t('hr.hiring.closeBody'), confirm: this.i.t('hr.hiring.close') });
    if (ok) await this.run(() => api.hr.closeHire(o.id), 'hr.hiring.closed');
  }
}

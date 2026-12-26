import { ChangeDetectionStrategy, Component, computed, inject, input, linkedSignal, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { CONTRACT_KINDS, fmtEgp, LIVE_STAGES, parseEgp, type ContractKind, type InterviewItem } from '@nova/shared';
import { api, query, QueryRegistry } from '../../core/api';
import { offerChip, stageChip, verdictChip } from '../../core/hiring';
import { dayOf, hrMessage, today } from '../../core/hr';
import { I18n } from '../../core/i18n';
import { saver } from '../../core/run';
import { Session } from '../../core/session';
import { Confirm } from '../../ui/confirm';
import { Icon } from '../../ui/icons';
import { Select, type SelectOption } from '../../ui/select';
import { Empty, Notice, PanelTitle } from '../../ui/ui';
import { FilePick } from './file-pick';

/** One candidate: who they are, the interviews, the offer the CEO approves, and the yes that opens their employee file. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, RouterLink, Empty, FilePick, Icon, Notice, PanelTitle, Select],
  host: { class: 'contents' },
  template: `
    @if (q.data(); as c) {
      <div class="flex flex-wrap items-center gap-3">
        <a [routerLink]="['/hiring/jobs', c.opening.id]" class="grid h-11 w-11 place-items-center rounded-lg text-ink hover:bg-sunken" [attr.aria-label]="i.t('common.back')"><nv-icon name="arrow-left" /></a>
        <div class="min-w-0 flex-[1_1_220px]">
          <h1 class="m-0 text-2xl leading-8 font-semibold"><bdi>{{ c.name }}</bdi> <span class="chip align-middle" [class]="stage(c.stage)">{{ i.t('hr.hiring.stage.' + c.stage) }}</span></h1>
          <p class="m-0 text-ink-muted"><bdi>{{ c.opening.title }}</bdi></p>
        </div>
        @if (live()) {
          <button type="button" class="btn btn-secondary" [disabled]="saving.busy()" (click)="end('REJECTED')">{{ i.t('hr.hiring.end') }}</button>
          <button type="button" class="btn btn-ghost" [disabled]="saving.busy()" (click)="end('WITHDREW')">{{ i.t('hr.hiring.withdrew') }}</button>
        } @else if (c.employeeId) {
          <a class="btn btn-secondary" [routerLink]="['/employees', c.employeeId]">{{ i.t('hr.hiring.openFile') }}</a>
        } @else {
          @if (c.opening.status === 'OPEN') {
            <button type="button" class="btn btn-secondary" [disabled]="saving.busy()" (click)="run(reopen, 'hr.hiring.reopened')">{{ i.t('hr.hiring.reopen') }}</button>
          }
          <button type="button" class="btn btn-ghost" [disabled]="saving.busy()" (click)="remove(c.name)">{{ i.t('hr.hiring.remove') }}</button>
        }
      </div>
      @if (c.file; as f) {
        <nv-notice tone="warn">{{ f.leftOn ? i.t('hr.hiring.fileLeft', { name: f.name, day: day(f.leftOn) }) : i.t('hr.hiring.file', { name: f.name }) }} <a class="link" [routerLink]="['/employees', f.id]">{{ i.t('hr.hiring.openFile') }}</a></nv-notice>
      }
      @if (saving.error(); as x) {
        <nv-notice tone="error">{{ x }}</nv-notice>
      }
      <div class="grid grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] items-start gap-6 max-lg:grid-cols-1">
        <div class="flex min-w-0 flex-col gap-6">
          <section class="panel">
            <nv-panel-title>{{ i.t('hr.hiring.interviews') }}
              @if (live() && c.opening.status === 'OPEN' && !booking()) {
                <button aside type="button" class="btn btn-secondary btn-sm" (click)="booking.set(true)">{{ i.t('hr.hiring.book') }}</button>
              }
            </nv-panel-title>
            @if (booking()) {
              <form class="flex flex-col gap-3 border-b border-line px-5 py-4" animate.enter="nv-enter" (ngSubmit)="book()">
                <div class="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
                  <label class="field">{{ i.t('hr.hiring.who') }}<nv-select name="who" [placeholder]="i.t('admin.choose')" [options]="people()" [(ngModel)]="who" /></label>
                  <label class="field">{{ i.t('hr.hiring.when') }}<input class="input" name="when" type="datetime-local" [(ngModel)]="when" /></label>
                  <label class="field col-span-full">{{ i.t('hr.hiring.place') }}<input class="input" name="place" maxlength="200" dir="auto" [placeholder]="i.t('hr.hiring.placeHint')" [(ngModel)]="place" /></label>
                </div>
                <p class="m-0 text-[13px] text-ink-muted">{{ i.t('hr.hiring.tellThem') }}</p>
                <div class="flex gap-2">
                  <button type="submit" class="btn btn-primary btn-sm" [disabled]="saving.busy() || !who() || !when() || place().trim().length < 2">{{ i.t('hr.hiring.bookSave') }}</button>
                  <button type="button" class="btn btn-ghost btn-sm" (click)="booking.set(false)">{{ i.t('common.cancel') }}</button>
                </div>
              </form>
            }
            <ul class="m-0 list-none p-0">
              @for (x of c.interviews; track x.id) {
                <li class="flex flex-wrap items-start gap-3 border-b border-line px-5 py-3 last:border-b-0">
                  <span class="min-w-0 flex-[1_1_220px]" [class.text-ink-muted]="x.cancelled">
                    <span class="block font-semibold"><bdi>{{ x.interviewer.name }}</bdi></span>
                    <span class="block text-[13px] text-ink-muted">{{ i.t('hr.hiring.nextAt', { at: i.dt(x.at), place: x.place }) }}</span>
                    @if (x.feedback) {
                      <span class="mt-1 block text-sm"><bdi>{{ x.feedback }}</bdi></span>
                    }
                  </span>
                  @if (x.cancelled) {
                    <span class="chip">{{ i.t('hr.hiring.off') }}</span>
                  } @else if (x.verdict) {
                    <span class="chip" [class]="verdict(x.verdict)">{{ i.t('hr.hiring.verdict.' + x.verdict) }}</span>
                  } @else {
                    @if (past(x)) {
                      <span class="chip bg-clock-soft! text-clock-ink!">{{ i.t('hr.hiring.noAnswer') }}</span>
                    }
                    <button type="button" class="btn btn-ghost btn-sm" [disabled]="saving.busy()" (click)="cancel(x)">{{ i.t('hr.hiring.cancel') }}</button>
                  }
                </li>
              } @empty {
                <li><nv-empty>{{ i.t('hr.hiring.noInterviews') }}</nv-empty></li>
              }
            </ul>
          </section>
          <section class="panel">
            <nv-panel-title>{{ i.t('hr.hiring.offer') }}
              @if (live() && c.opening.status === 'OPEN' && !waiting() && !offering()) {
                <button aside type="button" class="btn btn-secondary btn-sm" (click)="offering.set(true)">{{ i.t('hr.hiring.makeOffer') }}</button>
              }
            </nv-panel-title>
            @if (offering()) {
              <form class="flex flex-col gap-3 border-b border-line px-5 py-4" animate.enter="nv-enter" (ngSubmit)="offer()">
                <div class="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
                  <label class="field">{{ i.t('hr.hiring.job') }}<input class="input" name="jobTitle" maxlength="120" dir="auto" [(ngModel)]="jobTitle" /></label>
                  <label class="field">{{ i.t('hr.hiring.startsOn') }}<input class="input" name="startsOn" type="date" [(ngModel)]="startsOn" /></label>
                  <label class="field">{{ i.t('hr.basic') }}<input class="input" name="salary" dir="ltr" inputmode="decimal" [(ngModel)]="salary" /></label>
                  <label class="field">{{ i.t('hr.allowances') }}<input class="input" name="allowances" dir="ltr" inputmode="decimal" [(ngModel)]="allowances" /></label>
                  <label class="field">{{ i.t('hr.f.contractKind') }}<nv-select name="contract" [options]="contracts" [(ngModel)]="contract" /></label>
                  @if (contract() === 'FIXED') {
                    <label class="field">{{ i.t('hr.f.contractEnd') }}<input class="input" name="contractEnd" type="date" [min]="startsOn()" [(ngModel)]="contractEnd" /></label>
                  }
                </div>
                <div class="flex gap-2">
                  <button type="submit" class="btn btn-primary btn-sm" [disabled]="saving.busy() || !offerReady()">{{ i.t(ceo() ? 'hr.hiring.offerSave' : 'hr.hiring.offerSend') }}</button>
                  <button type="button" class="btn btn-ghost btn-sm" (click)="offering.set(false)">{{ i.t('common.cancel') }}</button>
                </div>
              </form>
            }
            <ul class="m-0 list-none p-0">
              @for (o of c.offers; track o.id) {
                <li class="flex flex-col gap-2 border-b border-line px-5 py-4 last:border-b-0">
                  <div class="flex flex-wrap items-center gap-x-3 gap-y-1"><b class="tabular">{{ i.t('hr.hiring.total', { total: egp(o.salary + o.allowances) }) }}</b><span class="chip" [class]="offerColor(o.status)">{{ i.t('hr.hiring.offerStatus.' + o.status) }}</span></div>
                  <div class="text-[13px] text-ink-muted"><bdi>{{ o.jobTitle }}</bdi> · {{ i.t('hr.hiring.starts', { day: day(o.startsOn) }) }} · {{ i.t('hr.contract.' + o.contractKind) }}@if (o.contractEnd) { {{ i.t('hr.hiring.until', { day: day(o.contractEnd) }) }}}</div>
                  <div class="text-[13px] text-ink-muted">{{ i.t('hr.basic') }} <bdi dir="ltr">{{ egp(o.salary) }}</bdi> · {{ i.t('hr.allowances') }} <bdi dir="ltr">{{ egp(o.allowances) }}</bdi></div>
                  @if (o.note) {
                    <div class="text-[13px]"><bdi>{{ o.note }}</bdi></div>
                  }
                  @if (o.status === 'PENDING' && ceo()) {
                    <div class="flex flex-wrap gap-2">
                      <button type="button" class="btn btn-primary btn-sm" [disabled]="saving.busy()" (click)="decide(true)">{{ i.t('hr.hiring.approve') }}</button>
                      <button type="button" class="btn btn-secondary btn-sm" [disabled]="saving.busy()" (click)="decide(false)">{{ i.t('hr.reject') }}</button>
                    </div>
                  } @else if (o.status === 'APPROVED') {
                    <div class="flex flex-wrap gap-2">
                      <button type="button" class="btn btn-primary btn-sm" [disabled]="saving.busy()" (click)="hire(c.name)">{{ i.t('hr.hiring.theyAccept') }}</button>
                      <button type="button" class="btn btn-secondary btn-sm" [disabled]="saving.busy()" (click)="endOffer('DECLINED')">{{ i.t('hr.hiring.theyDecline') }}</button>
                      <button type="button" class="btn btn-ghost btn-sm" [disabled]="saving.busy()" (click)="endOffer('CANCELLED')">{{ i.t('hr.hiring.offerCancel') }}</button>
                    </div>
                  } @else if (o.status === 'PENDING') {
                    <button type="button" class="btn btn-ghost btn-sm self-start" [disabled]="saving.busy()" (click)="endOffer('CANCELLED')">{{ i.t('hr.hiring.offerCancel') }}</button>
                  }
                </li>
              }
            </ul>
          </section>
        </div>
        <div class="flex min-w-0 flex-col gap-6">
          <section class="panel flex flex-col items-start gap-2 px-5 py-4">
            <bdi dir="ltr" class="font-semibold">{{ c.phone }}</bdi>
            @if (c.email) {
              <bdi dir="ltr">{{ c.email }}</bdi>
            }
            <div class="text-ink-muted">{{ c.referredBy ? i.t('hr.hiring.sentBy', { name: c.referredBy.name }) : i.t('hr.hiring.came.' + c.source) }}</div>
            @if (c.expects) {
              <div class="tabular">{{ i.t('hr.hiring.asks', { amount: egp(c.expects) }) }}</div>
            }
            @if (c.endNote) {
              <div class="text-[13px]"><bdi>{{ c.endNote }}</bdi></div>
            }
            @for (b of c.before; track b.candidateId) {
              <a class="link text-[13px]" [routerLink]="['/hiring/candidates', b.candidateId]">{{ i.t('hr.hiring.before', { job: b.title, stage: i.t('hr.hiring.stage.' + b.stage) }) }}</a>
            }
            <div class="mt-1 flex flex-wrap gap-2">
              @if (c.hasCv) {
                <button type="button" class="btn btn-secondary btn-sm" (click)="openCv()">{{ i.t('hr.hiring.openCv') }}</button>
              }
              @if (live()) {
                <nv-file-pick [label]="i.t(c.hasCv ? 'hr.hiring.newCv' : 'hr.hiring.addCv')" [file]="null" (fileChange)="setCv($event)" />
              }
            </div>
          </section>
          <section class="panel">
            <nv-panel-title>{{ i.t('hr.hiring.notes') }}</nv-panel-title>
            <form class="flex gap-2 border-b border-line px-5 py-4" (ngSubmit)="addNote()">
              <input class="input min-w-0 flex-1" name="note" maxlength="1000" dir="auto" [attr.aria-label]="i.t('hr.hiring.note')" [placeholder]="i.t('hr.hiring.note')" [(ngModel)]="note" />
              <button type="submit" class="btn btn-secondary" [disabled]="saving.busy() || note().trim().length < 2">{{ i.t('hr.hiring.noteSave') }}</button>
            </form>
            <ul class="m-0 flex list-none flex-col gap-3 px-5 py-4">
              @for (n of c.notes; track n.id) {
                <li class="text-sm"><bdi>{{ n.text }}</bdi><span class="block text-[13px] text-ink-muted"><bdi>{{ n.by.name }}</bdi> · {{ i.dt(n.at) }}</span></li>
              } @empty {
                <li class="text-ink-muted">{{ i.t('hr.hiring.noNotes') }}</li>
              }
            </ul>
          </section>
        </div>
      </div>
    } @else if (q.error()) {
      <nv-notice tone="error">{{ message(q.error()) }}</nv-notice>
    } @else {
      <nv-empty>{{ i.t('common.loading') }}</nv-empty>
    }
  `,
})
export class CandidatePage {
  protected readonly i = inject(I18n);
  private readonly s = inject(Session);
  private readonly router = inject(Router);
  private readonly confirm = inject(Confirm);
  private readonly registry = inject(QueryRegistry);
  readonly id = input.required<string>();
  protected readonly q = query(() => ['candidate', this.id()], () => api.hr.candidate(this.id()));
  private readonly staff = query(() => ['interviewers'], () => api.hr.interviewers());
  protected readonly saving = saver();
  protected readonly ceo = computed(() => this.s.has('CEO'));
  protected readonly live = computed(() => LIVE_STAGES.includes(this.q.data()?.stage ?? 'HIRED'));
  protected readonly waiting = computed(() => !!this.q.data()?.offers.some((o) => o.status === 'PENDING' || o.status === 'APPROVED'));
  protected readonly people = computed<SelectOption[]>(() => (this.staff.data() ?? []).map((p) => ({ value: p.id, label: p.name })));
  protected readonly contracts: SelectOption[] = CONTRACT_KINDS.map((k) => ({ value: k, label: this.i.t(`hr.contract.${k}`) }));
  protected readonly stage = stageChip;
  protected readonly verdict = verdictChip;
  protected readonly offerColor = offerChip;
  protected readonly egp = fmtEgp;
  protected readonly day = (d: string) => dayOf(this.i, d);
  protected readonly past = (x: InterviewItem) => new Date(x.at) < new Date();
  protected readonly message = (e: unknown) => hrMessage(this.i, e);

  protected readonly booking = signal(false);
  protected readonly who = signal('');
  protected readonly when = signal('');
  protected readonly place = signal('');
  protected readonly offering = signal(false);
  protected readonly jobTitle = linkedSignal(() => this.q.data()?.opening.title ?? '');
  protected readonly startsOn = signal('');
  protected readonly salary = signal('');
  protected readonly allowances = signal('');
  protected readonly contract = signal<ContractKind>('PERMANENT');
  protected readonly contractEnd = signal('');
  protected readonly note = signal('');
  protected readonly offerReady = computed(
    () => this.jobTitle().trim().length > 1 && !!this.startsOn() && !!parseEgp(this.salary()) && (!this.allowances() || parseEgp(this.allowances()) !== null) && (this.contract() !== 'FIXED' || this.contractEnd() > this.startsOn()),
  );

  protected async run(fn: () => Promise<unknown>, ok: string) {
    const done = await this.saving.run(fn, this.i.t(ok));
    if (done) {
      await this.q.reload();
      this.registry.invalidate('hiring', 'hiring-job', 'own-hiring');
    }
    return done;
  }
  protected readonly reopen = () => api.hr.reopenCandidate(this.id());

  protected async book() {
    const b = { interviewerId: this.who(), at: new Date(this.when()).toISOString(), place: this.place().trim() };
    if (!(await this.run(() => api.hr.bookInterview(this.id(), b), 'hr.hiring.booked'))) return;
    this.booking.set(false);
    this.when.set('');
  }
  protected async cancel(x: InterviewItem) {
    if (await this.confirm.ask({ title: this.i.t('hr.hiring.cancelTitle'), confirm: this.i.t('hr.hiring.cancel'), cancel: this.i.t('common.back') })) await this.run(() => api.hr.cancelInterview(x.id), 'hr.hiring.cancelled');
  }
  protected async offer() {
    const b = { jobTitle: this.jobTitle().trim(), startsOn: this.startsOn(), salary: parseEgp(this.salary())!, allowances: parseEgp(this.allowances()) ?? 0, contractKind: this.contract(), contractEnd: this.contract() === 'FIXED' ? this.contractEnd() : null };
    if (await this.run(() => api.hr.makeOffer(this.id(), b), this.ceo() ? 'hr.hiring.offerSaved' : 'hr.hiring.offerSent')) this.offering.set(false);
  }
  protected async decide(approve: boolean) {
    const note = approve ? undefined : await this.confirm.askReason({ title: this.i.t('hr.hiring.offerRefuse'), reasonLabel: this.i.t('hr.hiring.refuseWhy'), confirm: this.i.t('hr.reject') });
    if (note !== null) await this.run(() => api.hr.decideOffer(this.id(), { approve, note }), 'hr.hiring.answered');
  }
  protected endOffer(status: 'DECLINED' | 'CANCELLED') {
    return this.run(() => api.hr.endOffer(this.id(), { status }), 'hr.hiring.declined');
  }
  protected async hire(name: string) {
    if (!(await this.confirm.ask({ title: this.i.t('hr.hiring.hireTitle', { name }), body: this.i.t('hr.hiring.hireBody'), confirm: this.i.t('hr.hiring.theyAccept') }))) return;
    let made = '';
    if (!(await this.saving.run(async () => (made = (await api.hr.hireCandidate(this.id())).employeeId), this.i.t('hr.hiring.hiredDone', { name })))) return;
    this.registry.invalidate('hiring', 'hiring-job', 'candidate', 'moves', 'employees', 'employee-counts');
    await this.router.navigate(['/employees', made]);
  }
  protected async end(stage: 'REJECTED' | 'WITHDREW') {
    const name = this.q.data()!.name;
    const note = await this.confirm.askReason({ title: this.i.t('hr.hiring.endTitle', { name }), reasonLabel: this.i.t('hr.hiring.endWhy'), confirm: this.i.t(stage === 'REJECTED' ? 'hr.hiring.end' : 'hr.hiring.withdrew') });
    if (note !== null) await this.run(() => api.hr.endCandidate(this.id(), { stage, note }), 'hr.hiring.ended');
  }
  protected async remove(name: string) {
    if (!(await this.confirm.ask({ title: this.i.t('hr.hiring.removeTitle', { name }), body: this.i.t('hr.hiring.removeBody'), confirm: this.i.t('hr.hiring.remove'), danger: true }))) return;
    const job = this.q.data()!.opening.id;
    if (!(await this.saving.run(() => api.hr.removeCandidate(this.id()), this.i.t('hr.hiring.removed')))) return;
    this.registry.invalidate('hiring', 'hiring-job');
    await this.router.navigate(['/hiring/jobs', job]);
  }
  protected setCv(file: File | null) {
    if (file) void this.run(() => api.hr.setCandidateCv(this.id(), file), 'hr.hiring.cvSaved');
  }
  protected async openCv() {
    try {
      window.open((await api.hr.candidateCvUrl(this.id())).url, '_blank', 'noopener');
    } catch (e) {
      this.saving.error.set(this.message(e));
    }
  }
  protected async addNote() {
    if (await this.run(() => api.hr.addCandidateNote(this.id(), this.note().trim()), 'hr.saved')) this.note.set('');
  }
}

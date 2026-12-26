import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { fmtEgp, type EmployeeDetail, type EmployeeEventItem, type EmployeeInput } from '@nova/shared';
import { api, query, QueryRegistry } from '../../core/api';
import { dayOf, hrMessage } from '../../core/hr';
import { I18n } from '../../core/i18n';
import { Session } from '../../core/session';
import { Confirm } from '../../ui/confirm';
import { Flash } from '../../ui/flash';
import { Icon } from '../../ui/icons';
import { Empty, Notice, PanelTitle } from '../../ui/ui';
import { EmployeeForm } from './employee-form';
import { AttendanceMonthPanel } from './attendance-month';
import { EmployeeFacts } from './facts';
import { HeldPanel } from './held-panel';
import { HoursPanel } from './hours-panel';
import { LeavePanel } from './leave-panel';
import { LeavingForm, LeavingPanel } from './leaving-panel';
import { LettersPanel } from './letters-panel';
import { PayPanel } from './pay-panel';
import { Papers } from './papers';
import { SalaryPanel } from './salary-panel';

/** One employee's file: details, place in the org chart, salary, papers and everything that happened to it. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, HeldPanel, LeavingForm, LeavingPanel, LettersPanel, AttendanceMonthPanel, HoursPanel, Empty, EmployeeFacts, EmployeeForm, Icon, LeavePanel, Notice, PanelTitle, Papers, PayPanel, SalaryPanel],
  host: { class: 'contents' },
  template: `
    <div class="flex flex-wrap items-center gap-3">
      <a routerLink="/employees" class="grid h-11 w-11 place-items-center rounded-lg text-ink hover:bg-sunken" [attr.aria-label]="i.t('common.back')"><nv-icon name="arrow-left" /></a>
      @if (q.data(); as e) {
        <div class="min-w-0 flex-[1_1_220px]">
          <h1 class="m-0 text-2xl leading-8 font-semibold"><bdi>{{ e.name }}</bdi></h1>
          <p class="m-0 text-ink-muted">{{ i.t('hr.number', { n: e.number }) }}@if (e.jobTitle) { · <bdi>{{ e.jobTitle }}</bdi>}</p>
        </div>
        <div class="flex flex-wrap gap-2">
          @if (!editing()) {
            <button type="button" class="btn btn-secondary" (click)="editing.set(true)">{{ i.t('hr.edit') }}</button>
          }
          @if (e.leftOn) {
            <button type="button" class="btn btn-secondary" [disabled]="busy()" (click)="comeBack(e)">{{ i.t('hr.comeBack') }}</button>
          } @else if (!leaving() && e.userId !== s.me()?.id && moves.data() && !going()) {
            <button type="button" class="btn btn-ghost" (click)="leaving.set(true)">{{ i.t('hr.moves.start') }}</button>
          }
        </div>
      }
    </div>
    @if (q.data(); as e) {
      @if (e.leftOn) {
        <nv-notice tone="warn">{{ i.t('hr.ev.LEFT', { day: day(e.leftOn), reason: e.leftReason ?? '' }) }}</nv-notice>
      } @else if (e.gaps.length) {
        <nv-notice tone="warn">{{ i.t('hr.missing', { list: gaps(e) }) }}</nv-notice>
      }
      @if (leaving()) {
        <nv-leaving-form [employeeId]="e.id" [name]="e.name" [from]="e.startDate" (closed)="leaving.set(false)" (saved)="moved()" />
      }
      @if (going()) {
        <nv-leaving-panel [e]="e" [leaving]="going()!" [editable]="e.userId !== s.me()?.id" (changed)="moved()" />
      }
      @if (error()) {
        <nv-notice tone="error">{{ error() }}</nv-notice>
      }
      <div class="grid grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] items-start gap-6 max-lg:grid-cols-1">
        <div class="flex min-w-0 flex-col gap-6">
          @if (editing()) {
            <section class="panel"><nv-panel-title>{{ i.t('hr.edit') }}</nv-panel-title><nv-employee-form [value]="e" [linked]="!!e.userId" [save]="save" (closed)="editing.set(false)" /></section>
          } @else {
            <nv-employee-facts [e]="e" [showEmpty]="true" />
          }
          <nv-attendance-month [employeeId]="e.id" [editable]="e.userId !== s.me()?.id" />
        </div>
        <div class="flex min-w-0 flex-col gap-6">
          <nv-salary-panel [e]="e" (changed)="refresh()" />
          <nv-pay-panel [employeeId]="e.id" />
          <nv-leave-panel [employeeId]="e.id" [editable]="!e.leftOn && (e.userId !== s.me()?.id || s.has('CEO'))" />
          <nv-hours-panel [e]="e" (changed)="refresh()" />
          <section class="panel">
            <nv-panel-title>{{ i.t('hr.place') }}</nv-panel-title>
            <div class="flex flex-col gap-2 px-5 py-4">
              @for (p of e.places; track $index) {
                <div><span class="font-semibold">{{ i.t('roles.' + p.role) }}</span> · <bdi>{{ p.unit }}</bdi></div>
              }
              @if (e.userId) {
                <div class="text-[13px] text-ink-muted"><bdi dir="ltr">{{ e.email }}</bdi>@if (!e.loginOn) { · {{ i.t('hr.loginOff') }}}</div>
                @if (e.places.length) {
                  <a class="link text-[13px] font-semibold" [routerLink]="['/people', e.userId]">{{ i.t('hr.seeProfile') }}</a>
                }
              } @else {
                <div>{{ i.t('hr.noLogin') }}</div>
              }
              @if (!e.places.length && !e.leftOn) {
                <p class="m-0 text-[13px] text-ink-muted">{{ i.t('hr.placeHint') }}</p>
                @if (s.has('CEO')) {
                  <a class="link text-[13px] font-semibold" routerLink="/admin/org">{{ i.t('hr.openChart') }}</a>
                }
              }
            </div>
          </section>
          <nv-papers [papers]="e.documents" [employeeId]="e.id" (changed)="refresh()" />
          @if (moves.data(); as m) {
            <nv-held-panel [items]="m.property" [employeeId]="e.id" [canGive]="!e.leftOn" [editable]="e.userId !== s.me()?.id" (changed)="moved()" />
            <nv-letters-panel [items]="m.letters" [employeeId]="e.id" [editable]="e.userId !== s.me()?.id" (changed)="moved()" />
          }
          <section class="panel">
            <nv-panel-title>{{ i.t('hr.history') }}</nv-panel-title>
            <ul class="m-0 flex list-none flex-col gap-3 px-5 py-4">
              @for (h of e.history; track h.id) {
                <li class="text-sm">{{ line(h) }}<span class="block text-[13px] text-ink-muted">@if (h.by) {<bdi>{{ h.by.name }}</bdi> · }{{ i.dt(h.at) }}</span></li>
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
export class EmployeePage {
  protected readonly i = inject(I18n);
  protected readonly s = inject(Session);
  private readonly confirm = inject(Confirm);
  private readonly flash = inject(Flash);
  private readonly registry = inject(QueryRegistry);
  readonly id = input.required<string>();
  protected readonly q = query(() => ['employee', this.id()], () => api.hr.employee(this.id()));
  protected readonly moves = query(() => ['moves-of', this.id()], () => api.hr.movesOf(this.id()));
  /** Their leaving while it is open, and what is left to close after they left. */
  protected readonly going = computed(() => {
    const l = this.moves.data()?.leaving;
    return l && l.status !== 'REFUSED' && (l.status !== 'DONE' || (!!this.q.data()?.leftOn && l.steps.some((x) => !x.done))) ? l : null;
  });
  protected readonly editing = signal(false);
  protected readonly leaving = signal(false);
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly day = (d: string) => dayOf(this.i, d);
  protected readonly message = (e: unknown) => hrMessage(this.i, e);
  private readonly comma = computed(() => (this.i.locale === 'ar' ? '، ' : ', '));
  protected gaps = (e: EmployeeDetail) => e.gaps.map((g) => this.i.t(`hr.gap.${g}`)).join(this.comma());

  protected line(h: EmployeeEventItem): string {
    const d = h.data;
    return this.i.t(`hr.ev.${h.type}`, {
      fields: (d.changes ?? []).map((c) => this.i.t(`hr.f.${c.field}`)).join(this.comma()),
      paper: d.paper ? this.i.t(`hr.paper.${d.paper}`) : '',
      total: d.salary ? fmtEgp(d.salary + (d.allowances ?? 0)) : '',
      day: d.day ? this.day(d.day) : '',
      reason: d.reason ?? '',
      name: d.name ?? '',
      letter: d.letter ? this.i.t(`hr.moves.letter.${d.letter}`) : '',
      role: d.role ? this.i.t(`roles.${d.role}`) : '',
      unit: d.unit ?? '',
      days: d.days ?? this.i.t('hr.time.byLaw'),
      hours: d.checksIn === false ? this.i.t('hr.att.never') : (d.hours ?? this.i.t('hr.att.companyHours')),
    });
  }

  protected async refresh() {
    await this.q.reload();
    this.registry.invalidate('employees', 'employee-counts');
  }
  protected async moved() {
    this.leaving.set(false);
    await Promise.all([this.moves.reload(), this.refresh()]);
    this.registry.invalidate('moves');
  }
  protected readonly save = async (b: Partial<EmployeeInput>) => {
    await api.hr.updateEmployee(this.id(), b);
    this.editing.set(false);
    this.flash.show(this.i.t('hr.saved'));
    await this.refresh();
  };

  private async run(fn: () => Promise<unknown>, ok: string) {
    this.busy.set(true);
    this.error.set('');
    try {
      await fn();
      this.flash.show(ok);
      await this.moved();
    } catch (e) {
      this.error.set(this.message(e));
    } finally {
      this.busy.set(false);
    }
  }
  protected async comeBack(e: EmployeeDetail) {
    const ok = await this.confirm.ask({ title: this.i.t('hr.comeBackTitle', { name: e.name }), body: this.i.t('hr.comeBackBody'), confirm: this.i.t('hr.comeBack') });
    if (ok) await this.run(() => api.hr.comeBack(e.id), this.i.t('hr.cameBack', { name: e.name }));
  }
}

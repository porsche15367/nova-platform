import { ChangeDetectionStrategy, Component, computed, inject, input, linkedSignal, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { AttendanceFix, AttendanceRow, AttendanceState } from '@nova/shared';
import { api, query, QueryRegistry } from '../../core/api';
import { clockOf, dayOf, hrMessage, mapLink, today } from '../../core/hr';
import { I18n } from '../../core/i18n';
import { Session } from '../../core/session';
import { Confirm } from '../../ui/confirm';
import { Flash } from '../../ui/flash';
import { Empty, Notice, PageHeader, PanelTitle } from '../../ui/ui';
import { DayFix } from './day-fix';
import { notesOf, STATE_CHIP, timesOf } from './day-text';

const FILTERS = { ALL: null, IN: ['PRESENT', 'LATE'], LATE: ['LATE'], OUT: ['ABSENT', 'NOT_YET'], AWAY: ['EXCUSED'], LEAVE: ['LEAVE'] } as const satisfies Record<string, readonly AttendanceState[] | null>;
type Filter = keyof typeof FILTERS;

/** Who is in on a day. HR also corrects days and decides on what employees asked for; managers see their own people. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, DayFix, Empty, Notice, PageHeader, PanelTitle],
  host: { class: 'contents' },
  template: `
    <nv-page-header [title]="i.t('hr.att.title')" [subtitle]="i.t('hr.att.subtitle')">
      @if (hr()) {
        <a class="btn btn-secondary" routerLink="/attendance/setup">{{ i.t('hr.att.set') }}</a>
      }
    </nv-page-header>
    @if (hr() && fixes.data()?.length) {
      <section class="panel">
        <nv-panel-title>{{ i.t('hr.att.waiting') }}</nv-panel-title>
        <ul class="m-0 list-none p-0">
          @for (f of fixes.data(); track f.id) {
            <li class="flex flex-wrap items-center gap-x-6 gap-y-2 border-b border-line px-5 py-3 last:border-b-0">
              <div class="min-w-0 flex-[1_1_280px]">
                <div class="font-semibold"><bdi>{{ f.name }}</bdi> · {{ date(f.day) }}</div>
                <div class="text-[13px]">{{ i.t('hr.att.askedRow', { from: clock(f.checkIn), to: clock(f.checkOut) }) }}</div>
                <div class="text-[13px] text-ink-muted"><bdi>{{ f.reason }}</bdi></div>
              </div>
              @if (f.askedBy.id === s.me()?.id && !s.has('CEO')) {
                <span class="text-[13px] text-ink-muted">{{ i.t('hr.status.PENDING') }}</span>
              } @else {
                <div class="flex gap-2">
                  <button type="button" class="btn btn-primary btn-sm" [disabled]="busy()" (click)="decide(f, true)">{{ i.t('hr.att.approve') }}</button>
                  <button type="button" class="btn btn-secondary btn-sm" [disabled]="busy()" (click)="decide(f, false)">{{ i.t('hr.att.reject') }}</button>
                </div>
              }
            </li>
          }
        </ul>
      </section>
    }
    @if (error()) {
      <nv-notice tone="error">{{ error() }}</nv-notice>
    }
    <section class="panel min-w-0 overflow-hidden">
      <div class="flex flex-wrap items-center gap-3 border-b border-line px-5 py-3">
        <div class="flex items-center gap-2">
          <button type="button" class="btn btn-secondary btn-sm" [attr.aria-label]="i.t('hr.att.prev')" (click)="move(-1)"><span aria-hidden="true" class="rtl:-scale-x-100">‹</span></button>
          <input class="input h-9! w-40" type="date" [attr.aria-label]="i.t('hr.att.day')" [max]="now" [value]="date$()" (change)="pick($event)" />
          <button type="button" class="btn btn-secondary btn-sm" [attr.aria-label]="i.t('hr.att.next')" [disabled]="date$() >= now" (click)="move(1)"><span aria-hidden="true" class="rtl:-scale-x-100">›</span></button>
        </div>
        <div class="flex flex-wrap gap-2" role="group" [attr.aria-label]="i.t('hr.att.title')">
          @for (f of filters; track f) {
            <button type="button" class="btn btn-sm" [class]="filter() === f ? 'btn-primary' : 'btn-secondary'" [attr.aria-pressed]="filter() === f" (click)="filter.set(f)">{{ i.t('hr.att.filter.' + f) }} <span class="tabular opacity-80">{{ count(f) }}</span></button>
          }
        </div>
      </div>
      @if (q.data(); as b) {
        @if (!b.ready) {
          <nv-notice tone="warn" class="m-4">{{ i.t('hr.att.notReady') }} @if (hr()) {{{ i.t('hr.att.notReadyHr') }}}</nv-notice>
        } @else if (b.holiday) {
          <nv-notice class="m-4">{{ i.t('hr.att.holiday', { name: b.holiday }) }}</nv-notice>
        } @else if (!b.workday) {
          <nv-notice class="m-4">{{ i.t('hr.att.weekend') }}</nv-notice>
        }
        <ul class="m-0 list-none p-0">
          @for (r of rows(); track r.employeeId) {
            <li class="flex flex-col gap-2 border-b border-line px-5 py-3 last:border-b-0">
              <div class="flex flex-wrap items-start gap-x-6 gap-y-1">
                <span class="min-w-0 flex-[1_1_220px]">
                  @if (hr()) {
                    <a class="block font-semibold text-ink no-underline hover:underline" [routerLink]="['/employees', r.employeeId]"><bdi>{{ r.name }}</bdi></a>
                  } @else {
                    <span class="block font-semibold"><bdi>{{ r.name }}</bdi></span>
                  }
                  <span class="block text-[13px] text-ink-muted"><bdi>{{ r.jobTitle }}</bdi>@if (r.unit) { · <bdi>{{ r.unit }}</bdi>}</span>
                </span>
                <span class="flex min-w-0 flex-[1_1_240px] flex-col items-start gap-1">
                  <span class="flex flex-wrap items-center gap-2"><span class="chip" [class]="chip[r.state]">{{ i.t('hr.att.state.' + r.state) }}</span><span class="tabular text-[13px]"><bdi>{{ times(r) }}</bdi></span></span>
                  @for (n of notes(r); track n) {
                    <span class="text-[13px] text-ink-muted"><bdi>{{ n }}</bdi></span>
                  }
                </span>
                <span class="flex min-w-0 flex-[1_1_180px] flex-col items-start gap-1 text-[13px]">
                  @if (r.proof; as p) {
                    @if (p.office) {
                      <span class="text-ink-muted">{{ i.t('hr.att.atOffice', { office: p.office }) }}</span>
                    }
                    @if (p.in; as at) {
                      <a class="link" target="_blank" rel="noopener noreferrer" [href]="map(at)">{{ i.t('hr.att.awayIn') }}</a>
                    }
                    @if (p.out; as at) {
                      <a class="link" target="_blank" rel="noopener noreferrer" [href]="map(at)">{{ i.t('hr.att.awayOut') }}</a>
                    }
                    @if (p.sharedWith.length) {
                      <span class="font-medium text-urgent">{{ i.t('hr.att.shared', { names: p.sharedWith.join(i.locale === 'ar' ? '، ' : ', ') }) }}</span>
                    }
                  }
                  @if (hr() && b.ready && fixing() !== r.employeeId && !r.mine) {
                    <button type="button" class="link" (click)="fixing.set(r.employeeId)">{{ i.t('hr.att.fix') }}</button>
                  }
                </span>
              </div>
              @if (fixing() === r.employeeId) {
                <nv-day-fix [d]="r" [employeeId]="r.employeeId" (closed)="fixing.set('')" />
              }
            </li>
          } @empty {
            <li><nv-empty>{{ i.t('hr.att.nobody') }}</nv-empty></li>
          }
        </ul>
      } @else if (q.error()) {
        <nv-notice tone="error" class="m-4">{{ message(q.error()) }}</nv-notice>
      } @else {
        <nv-empty>{{ i.t('common.loading') }}</nv-empty>
      }
    </section>
  `,
})
export class AttendancePage {
  protected readonly i = inject(I18n);
  protected readonly s = inject(Session);
  private readonly confirm = inject(Confirm);
  private readonly flash = inject(Flash);
  private readonly registry = inject(QueryRegistry);
  /** From an alert's link: ?day=2026-01-05. */
  readonly day = input<string>();
  protected readonly now = today();
  protected readonly date$ = linkedSignal(() => (/^\d{4}-\d{2}-\d{2}$/.test(this.day() ?? '') ? this.day()! : this.now));
  protected readonly hr = computed(() => this.s.has('CEO', 'HR'));
  protected readonly chip = STATE_CHIP;
  protected readonly filters = Object.keys(FILTERS) as Filter[];
  protected readonly filter = signal<Filter>('ALL');
  protected readonly fixing = signal('');
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly q = query(() => ['attendance', this.date$()], () => api.hr.attendance(this.date$()), { refreshMs: 60_000 });
  protected readonly fixes = query(() => (this.hr() ? ['attendance-fixes'] : null), () => api.hr.fixes());
  private readonly match = (r: AttendanceRow, f: Filter) => !FILTERS[f] || (FILTERS[f] as readonly AttendanceState[]).includes(r.state);
  protected readonly rows = computed(() => (this.q.data()?.items ?? []).filter((r) => this.match(r, this.filter())));
  protected readonly count = (f: Filter) => (this.q.data()?.items ?? []).filter((r) => this.match(r, f)).length;
  protected readonly date = (d: string) => dayOf(this.i, d);
  protected readonly clock = (t: string | null) => (t ? clockOf(this.i, t) : this.i.t('hr.att.dash'));
  protected readonly times = (r: AttendanceRow) => timesOf(this.i, r);
  protected readonly notes = (r: AttendanceRow) => notesOf(this.i, { ...r, holiday: null }, r.day < this.now);
  protected readonly map = mapLink;
  protected readonly message = (e: unknown) => hrMessage(this.i, e);

  protected pick(e: Event) {
    const v = (e.target as HTMLInputElement).value;
    if (v) this.show(v);
  }
  protected move(n: number) {
    this.show(new Date(Date.parse(`${this.date$()}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10));
  }
  private show(day: string) {
    this.fixing.set('');
    this.date$.set(day);
  }

  protected async decide(f: AttendanceFix, approve: boolean) {
    const note = approve ? undefined : await this.confirm.askReason({ title: this.i.t('hr.att.rejectTitle'), reasonLabel: this.i.t('hr.att.rejectWhy'), confirm: this.i.t('hr.att.reject') });
    if (note === null) return;
    this.busy.set(true);
    this.error.set('');
    try {
      await api.hr.decideFix(f.id, approve, note);
      this.flash.show(this.i.t('hr.att.decided'));
    } catch (e) {
      this.error.set(this.message(e));
    } finally {
      this.busy.set(false);
      this.registry.invalidate('attendance', 'attendance-fixes');
    }
  }
}

import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { PAY_CHOICE_KINDS, PAY_CHOICES, type LeaveItem, type LeaveToDecide } from '@nova/shared';
import { api, query, QueryRegistry } from '../../core/api';
import { daysText, hrMessage, leaveDates, today } from '../../core/hr';
import { I18n } from '../../core/i18n';
import { Session } from '../../core/session';
import { Confirm } from '../../ui/confirm';
import { Flash } from '../../ui/flash';
import { Select, type SelectOption } from '../../ui/select';
import { Empty, Notice, PageHeader, PanelTitle } from '../../ui/ui';
import { LeaveCut } from './leave-cut';

/** Requests for time off that wait for the reader, with what to know before answering, and who is off soon. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, Empty, LeaveCut, Notice, PageHeader, PanelTitle, Select],
  host: { class: 'contents' },
  template: `
    <nv-page-header [title]="i.t('hr.time.title')" [subtitle]="i.t('hr.time.subtitle')" />
    @if (error()) {
      <nv-notice tone="error">{{ error() }}</nv-notice>
    }
    <section class="panel">
      <nv-panel-title>{{ i.t('hr.time.waiting') }}</nv-panel-title>
      @if (waiting.data(); as list) {
        <ul class="m-0 list-none p-0">
          @for (r of list; track r.id) {
            <li class="flex flex-wrap items-start gap-x-6 gap-y-3 border-b border-line px-5 py-4 last:border-b-0">
              <div class="min-w-0 flex-[2_1_300px]">
                <div class="font-semibold"><bdi>{{ r.name }}</bdi>@if (r.jobTitle) {<span class="font-normal text-ink-muted"> · <bdi>{{ r.jobTitle }}</bdi></span>}</div>
                <div>{{ i.t('hr.time.kind.' + r.kind) }} · <bdi>{{ dates(r) }}</bdi>@if (r.kind !== 'HOURS') { · {{ days(r.days) }}}</div>
                @if (r.reason) {
                  <div class="text-[13px] text-ink-muted"><bdi>{{ r.reason }}</bdi></div>
                }
                @if (r.paper && hr()) {
                  <button type="button" class="link text-[13px]" (click)="openPaper(r)">{{ i.t('hr.time.openPaper') }}</button>
                }
              </div>
              <div class="flex min-w-0 flex-[1_1_240px] flex-col gap-1 text-[13px]">
                @if (r.preview.left !== null) {
                  <span>{{ i.t('hr.time.stays', { n: r.preview.left }) }}</span>
                }
                @if (r.preview.meetings) {
                  <span class="font-medium text-clock-ink">{{ i.t('hr.time.theirMeetings', { n: r.preview.meetings }) }}</span>
                }
                @if (r.preview.interviews) {
                  <span class="font-medium text-clock-ink">{{ i.t('hr.time.theirInterviews', { n: r.preview.interviews }) }}</span>
                }
                @if (r.preview.alsoOff.length) {
                  <span class="font-medium text-clock-ink">{{ i.t('hr.time.alsoOff', { names: r.preview.alsoOff.join(i.locale === 'ar' ? '، ' : ', ') }) }}</span>
                }
                @if (r.final && r.status === 'MANAGER' && r.manager && r.manager.id !== s.me()?.id) {
                  <span class="text-ink-muted">{{ i.t('hr.time.firstManager', { name: r.manager.name }) }}</span>
                }
              </div>
              <div class="flex flex-wrap items-end gap-2 max-sm:w-full">
                @if (r.final && choosesPay(r)) {
                  <label class="field w-28">{{ i.t('hr.time.pay') }}<nv-select [options]="pays" [ariaLabel]="i.t('hr.time.pay')" [value]="pay()[r.id] ?? '100'" (valueChange)="setPay(r.id, $event)" /></label>
                }
                <button type="button" class="btn btn-primary btn-sm" [disabled]="busy()" (click)="decide(r, true)">{{ i.t('hr.time.approve') }}</button>
                <button type="button" class="btn btn-secondary btn-sm" [disabled]="busy()" (click)="decide(r, false)">{{ i.t('hr.time.reject') }}</button>
              </div>
            </li>
          } @empty {
            <li><nv-empty>{{ i.t('hr.time.nothing') }}</nv-empty></li>
          }
        </ul>
      } @else if (waiting.error()) {
        <nv-notice tone="error" class="m-4">{{ message(waiting.error()) }}</nv-notice>
      } @else {
        <nv-empty>{{ i.t('common.loading') }}</nv-empty>
      }
    </section>
    <section class="panel">
      <nv-panel-title>{{ i.t('hr.time.upcoming') }}</nv-panel-title>
      @if (upcoming.data(); as list) {
        <ul class="m-0 list-none p-0">
          @for (r of list; track r.id) {
            <li class="flex flex-col gap-1 border-b border-line px-5 py-3 last:border-b-0">
              <div class="flex flex-wrap items-center gap-x-6 gap-y-1">
                <span class="min-w-0 flex-[1_1_200px]">
                  @if (hr()) {
                    <a class="font-semibold text-ink no-underline hover:underline" [routerLink]="['/employees', r.employeeId]"><bdi>{{ r.name }}</bdi></a>
                  } @else {
                    <span class="font-semibold"><bdi>{{ r.name }}</bdi></span>
                  }
                  @if (r.from <= now && r.kind !== 'HOURS') {
                    <span class="chip ms-2 bg-action-soft! text-action!">{{ i.t('hr.att.state.LEAVE') }}</span>
                  }
                </span>
                <span class="min-w-0 flex-[2_1_260px] text-[13px]">{{ i.t('hr.time.kind.' + r.kind) }} · <bdi>{{ dates(r) }}</bdi></span>
                @if (hr() && cutting() !== r.id) {
                  <button type="button" class="link text-[13px]" (click)="cutting.set(r.id)">{{ i.t('hr.time.cut') }}</button>
                }
              </div>
              @if (cutting() === r.id) {
                <nv-leave-cut [r]="r" (closed)="cutting.set('')" />
              }
            </li>
          } @empty {
            <li><nv-empty>{{ i.t('hr.time.nobody') }}</nv-empty></li>
          }
        </ul>
      } @else if (upcoming.error()) {
        <nv-notice tone="error" class="m-4">{{ message(upcoming.error()) }}</nv-notice>
      } @else {
        <nv-empty>{{ i.t('common.loading') }}</nv-empty>
      }
    </section>
  `,
})
export class LeavePage {
  protected readonly i = inject(I18n);
  protected readonly s = inject(Session);
  private readonly confirm = inject(Confirm);
  private readonly flash = inject(Flash);
  private readonly registry = inject(QueryRegistry);
  protected readonly now = today();
  protected readonly hr = computed(() => this.s.has('CEO', 'HR'));
  protected readonly waiting = query(() => ['leave-waiting'], () => api.hr.leaveWaiting(), { refreshMs: 60_000 });
  protected readonly upcoming = query(() => ['leave-upcoming'], () => api.hr.leaveUpcoming());
  protected readonly cutting = signal('');
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  /** How much of the days is paid, by request, for the kinds where HR decides. */
  protected readonly pay = signal<Record<string, string>>({});
  protected readonly pays: SelectOption[] = PAY_CHOICES.map((n) => ({ value: String(n), label: this.i.t('hr.time.payPart', { n }) }));
  protected readonly choosesPay = (r: LeaveItem) => PAY_CHOICE_KINDS.includes(r.kind);
  protected readonly dates = (r: LeaveItem) => leaveDates(this.i, r);
  protected readonly days = (n: number) => daysText(this.i, n);
  protected readonly message = (e: unknown) => hrMessage(this.i, e);

  protected setPay(id: string, v: string) {
    this.pay.update((p) => ({ ...p, [id]: v }));
  }
  protected async openPaper(r: LeaveItem) {
    try {
      window.open((await api.hr.leavePaperUrl(r.id)).url, '_blank', 'noopener');
    } catch (e) {
      this.error.set(this.message(e));
    }
  }
  protected async decide(r: LeaveToDecide, approve: boolean) {
    const note = approve ? undefined : await this.confirm.askReason({ title: this.i.t('hr.time.rejectTitle'), reasonLabel: this.i.t('hr.time.rejectWhy'), confirm: this.i.t('hr.time.reject') });
    if (note === null) return;
    this.busy.set(true);
    this.error.set('');
    try {
      await api.hr.decideLeave(r.id, { approve, note, ...(approve && r.final && this.choosesPay(r) ? { pay: Number(this.pay()[r.id] ?? 100) } : {}) });
      this.flash.show(this.i.t(approve && !r.final ? 'hr.time.passed' : 'hr.time.done'));
    } catch (e) {
      this.error.set(this.message(e));
    } finally {
      this.busy.set(false);
      this.registry.invalidate('leave-waiting', 'leave-upcoming', 'attendance');
    }
  }
}

import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { fmtDay, fmtTime, type AttendanceToday } from '@nova/shared';
import { api, query, QueryRegistry } from '../core/api';
import { clockOf, hrMessage, whereAmI } from '../core/hr';
import { I18n } from '../core/i18n';
import { Notice } from './ui';

const EVERY_MS = 5 * 60_000;

/** Reads today and checks in or out from where the device is. Shared by the bar on every page and the card in My work. */
@Component({ template: '' })
abstract class Checks {
  protected readonly i = inject(I18n);
  private readonly registry = inject(QueryRegistry);
  protected readonly q = query(() => ['my-today'], () => api.hr.myToday(), { refreshMs: EVERY_MS });
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly time = (t: string) => clockOf(this.i, t);
  protected readonly at = (iso: string) => fmtTime(iso, this.i.locale);

  protected async go(way: 'in' | 'out') {
    this.busy.set(true);
    this.error.set('');
    try {
      const here = await whereAmI();
      await (way === 'in' ? api.hr.checkIn(here) : api.hr.checkOut(here));
      this.registry.invalidate('my-today', 'my-attendance', 'attendance');
    } catch (e) {
      this.error.set(hrMessage(this.i, e));
    } finally {
      this.busy.set(false);
    }
  }
}

/** On every page until the person has checked in, and again after work until they check out. */
@Component({
  selector: 'nv-check-in-bar',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Notice],
  host: { class: 'empty:hidden' },
  template: `
    @if (q.data()?.due; as due) {
      <section class="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg bg-clock-soft px-4 py-3 text-clock-ink" [attr.aria-label]="i.t('hr.att.title')" animate.enter="nv-enter">
        <div class="min-w-0 flex-[1_1_240px]">
          <span class="font-semibold">{{ i.t(due === 'IN' ? 'hr.att.dueIn' : 'hr.att.dueOut') }}</span>
          @if (due === 'IN' && q.data()?.away; as m) {
            <span class="block text-[13px]">{{ i.t('hr.att.awayToday', { client: m.client, time: at(m.at) }) }}</span>
          }
        </div>
        <button type="button" class="btn btn-primary btn-sm" [disabled]="busy()" (click)="go(due === 'IN' ? 'in' : 'out')">{{ i.t(busy() ? 'hr.att.finding' : due === 'IN' ? 'hr.att.in' : 'hr.att.out') }}</button>
        @if (error()) {
          <nv-notice tone="error" class="w-full">{{ error() }}</nv-notice>
        }
      </section>
    }
  `,
})
export class CheckInBar extends Checks {}

/** Today for an employee: their hours, check in, check out, and the client meeting that excuses them. */
@Component({
  selector: 'nv-check-in',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Notice],
  host: { class: 'block' },
  template: `
    @if (q.data(); as t) {
      <div class="flex flex-wrap items-center gap-x-6 gap-y-3 px-5 py-4">
        <div class="min-w-0 flex-[1_1_260px]">
          @if (!t.ready) {
            <span class="text-ink-muted">{{ i.t('hr.att.notReadyMine') }}</span>
          } @else if (t.startsOn) {
            <div class="text-lg font-semibold">{{ i.t('hr.att.startsOn', { day: day(t.startsOn) }) }}</div>
          } @else {
            @if (t.day.checkIn) {
              <div class="text-lg font-semibold">
                {{ i.t('hr.att.inAt', { time: time(t.day.checkIn) }) }}
                @if (t.day.checkOut) {
                  <span class="block">{{ i.t('hr.att.outAt', { time: time(t.day.checkOut) }) }}</span>
                }
              </div>
            } @else {
              <div class="text-lg font-semibold">{{ i.t(t.day.state === 'OFF' ? 'hr.att.offToday' : t.day.state === 'FREE' ? 'hr.att.neverHint' : t.day.state === 'EXCUSED' || t.day.state === 'LEAVE' ? 'hr.att.state.' + t.day.state : 'hr.att.dueIn') }}</div>
            }
            @if (t.day.dueIn && t.day.dueOut) {
              <div class="text-[13px] text-ink-muted">{{ i.t('hr.att.hours', { from: time(t.day.dueIn), to: time(t.day.dueOut) }) }}</div>
            }
            @if (note(t); as n) {
              <div class="mt-1 text-[13px]">{{ n }}</div>
            }
          }
        </div>
        @if (t.ready && !t.startsOn && t.day.state !== 'FREE') {
          <div class="flex flex-col gap-1 max-sm:w-full">
            <button type="button" class="btn" [class]="t.day.checkIn && t.due !== 'OUT' ? 'btn-secondary' : 'btn-primary'" [disabled]="busy()" (click)="go(t.day.checkIn ? 'out' : 'in')">
              {{ i.t(busy() ? 'hr.att.finding' : !t.day.checkIn ? 'hr.att.in' : t.day.checkOut ? 'hr.att.outAgain' : 'hr.att.out') }}
            </button>
            <span class="text-xs text-ink-muted">{{ i.t('hr.att.privacy') }}</span>
          </div>
        }
        @if (error()) {
          <nv-notice tone="error" class="w-full">{{ error() }}</nv-notice>
        }
      </div>
    }
  `,
})
export class CheckInCard extends Checks {
  protected readonly day = (d: string) => fmtDay(d, this.i.locale);
  protected readonly note = (t: AttendanceToday): string => {
    if (t.day.checkIn) return '';
    if (t.day.leave) return this.i.t(`hr.time.kind.${t.day.leave}`);
    if (t.day.state === 'EXCUSED' && t.day.meeting) return this.i.t('hr.att.morning', { client: t.day.meeting.client, time: this.at(t.day.meeting.at) });
    return t.away ? this.i.t('hr.att.awayToday', { client: t.away.client, time: this.at(t.away.at) }) : '';
  };
}

import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, Injectable, input, signal } from '@angular/core';
import type { LeadSummary } from '@nova/shared';
import { fmtMoney, fmtNumber, I18n } from '../core/i18n';
import { Icon } from './icons';

/** "Apartment, 3 rooms, Mountain View" and friends. */
@Injectable({ providedIn: 'root' })
export class LeadText {
  private i = inject(I18n);
  /** The list comma in the reader's language: "، " in Arabic. */
  readonly sep = this.i.dir === 'rtl' ? '، ' : ', ';
  want(l: Pick<LeadSummary, 'propertyType' | 'rooms' | 'project'>) {
    const parts = [l.propertyType ? this.i.t(`types.${l.propertyType}`) : this.i.t('common.request')];
    if (l.rooms) parts.push(`${l.rooms} ${this.i.t('intake.rooms').toLowerCase()}`);
    if (l.project) parts.push(l.project);
    return parts.join(this.sep);
  }
  budget(l: Pick<LeadSummary, 'budgetMin' | 'budgetMax'>) {
    if (!l.budgetMin && !l.budgetMax) return '—';
    if (l.budgetMin && l.budgetMax) return `${fmtMoney(l.budgetMin)} ${this.i.t('common.to')} ${fmtMoney(l.budgetMax)}`;
    return fmtMoney(l.budgetMin ?? l.budgetMax);
  }
  source(l: Pick<LeadSummary, 'source'>) {
    return this.i.t(`sources.${l.source}`);
  }
  /** "26 Dec, 5:00 pm · Our office" */
  meeting(l: Pick<LeadSummary, 'meetingAt' | 'meetingPlace'>) {
    return [this.i.dt(l.meetingAt), l.meetingPlace ? this.i.t(`meetings.places.${l.meetingPlace}`) : ''].filter(Boolean).join(' · ');
  }
  /** The booked meeting, the attempts or the reason as labelled rows, for a lead's details. */
  progress(l: Pick<LeadSummary, 'meetingAt' | 'meetingPlace' | 'notReachableCount' | 'lostReason'>): Array<[string, string]> {
    return [
      ...(l.meetingAt ? [[this.i.t('meetings.meeting'), this.meeting(l)] as [string, string]] : []),
      ...(l.notReachableCount ? [[this.i.t('lost.attemptsLabel'), String(l.notReachableCount)] as [string, string]] : []),
      ...(l.lostReason ? [[this.i.t('lost.reason'), this.i.t(`lost.reasons.${l.lostReason}`)] as [string, string]] : []),
    ];
  }
  /** What stands beside the status: when to call back or meet, how often they were tried, or why they said no. */
  next(l: Pick<LeadSummary, 'status' | 'callbackAt' | 'meetingAt' | 'meetingPlace' | 'notReachableCount' | 'lostReason'>): string | null {
    if (l.status === 'CALL_BACK' && l.callbackAt) return this.i.dt(l.callbackAt);
    if (l.status === 'MEETING' && l.meetingAt) return this.meeting(l);
    if (l.status === 'NOT_REACHABLE' && l.notReachableCount > 1) return this.i.t('lost.attempts', { n: l.notReachableCount });
    if (l.status === 'NOT_INTERESTED' && l.lostReason) return this.i.t(`lost.reasons.${l.lostReason}`);
    return null;
  }
}

/** A ticking "now", every 20 seconds, so clocks count down. */
export function nowSignal(ms = 20_000) {
  const now = signal(Date.now());
  const id = setInterval(() => now.set(Date.now()), ms);
  inject(DestroyRef).onDestroy(() => clearInterval(id));
  return now.asReadonly();
}

/**
 * The response clock: the one loud thing on screen. A chip plus a bar that drains.
 * Words carry the state, so it never relies on colour alone.
 */
@Component({
  selector: 'nv-clock',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon],
  host: { class: 'inline-flex flex-col items-end gap-1' },
  template: `
    @if (state(); as s) {
      <span class="inline-flex items-center gap-1 rounded-[4px] px-2 py-0.5 text-xs leading-[18px] font-semibold whitespace-nowrap" [class]="s.chip">
        <nv-icon name="clock" />
        {{ s.overdue ? i.t('clock.overdue', { n: i.dur(s.over) }) : i.t('clock.left', { n: i.dur(s.left) }) }}
      </span>
      @if (bar()) {
        <span aria-hidden="true" class="h-1 w-[88px] rounded-sm bg-sunken">
          <span class="block h-1 rounded-sm" [class]="s.fill" [style.width.%]="s.width"></span>
        </span>
      }
    }
  `,
})
export class ResponseClock {
  protected readonly i = inject(I18n);
  readonly deadline = input.required<string | null>();
  readonly assignedAt = input<string | null>(null);
  readonly bar = input(true);
  private readonly now = nowSignal();
  protected readonly state = computed(() => {
    const d = this.deadline();
    if (!d) return null;
    const now = this.now();
    const end = new Date(d).getTime();
    const a = this.assignedAt();
    const start = a ? new Date(a).getTime() : end - 15 * 60_000;
    const left = Math.ceil((end - now) / 60_000);
    const frac = Math.max(0, Math.min(1, (end - now) / Math.max(1, end - start)));
    const overdue = left <= 0;
    const low = !overdue && left <= 5;
    return {
      overdue,
      left,
      over: Math.max(1, -left),
      width: overdue ? 100 : frac * 100,
      chip: overdue ? 'bg-urgent text-urgent-ink' : low ? 'bg-clock-soft text-clock-ink' : 'bg-action-soft text-action',
      fill: overdue ? 'bg-urgent' : low ? 'bg-clock' : 'bg-action',
    };
  });
}

/**
 * Horizontal bars, one hue, labels on the bars' start side. Values are written out,
 * so nothing depends on reading the bar length alone.
 */
@Component({
  selector: 'nv-bar-list',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <!-- One grid for all rows, so every bar is drawn on the same scale however long its number is. -->
    <ul class="m-0 grid list-none grid-cols-[minmax(110px,180px)_1fr_auto] gap-x-3 gap-y-2 p-0 max-sm:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_auto]">
      @for (it of items(); track it.label) {
        <li class="col-span-3 grid grid-cols-subgrid items-center">
          <span class="text-[13px] sm:truncate">{{ it.label }}</span>
          <span class="h-3 rounded-sm bg-sunken" aria-hidden="true">
            <span class="block h-3 rounded-sm bg-action" [style.width.%]="(it.value / max()) * 100"></span>
          </span>
          <span class="tabular inline-flex min-w-10 items-baseline justify-end gap-1.5 font-semibold max-sm:flex-col max-sm:items-end max-sm:gap-0">
            <span>{{ num(it.value) }}</span>
            @if (it.hint) {
              <span class="whitespace-nowrap text-xs font-normal text-ink-muted">{{ it.hint }}</span>
            }
          </span>
        </li>
      }
    </ul>
  `,
})
export class BarList {
  readonly items = input.required<Array<{ label: string; value: number; hint?: string }>>();
  protected readonly max = computed(() => Math.max(1, ...this.items().map((i) => i.value)));
  protected readonly num = fmtNumber;
}

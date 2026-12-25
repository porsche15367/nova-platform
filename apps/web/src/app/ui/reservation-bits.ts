import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { CdkTrapFocus } from '@angular/cdk/a11y';
import { FormsModule } from '@angular/forms';
import { dayAfter, fmtDay, RESERVATION_MAX_DAYS, reservationState } from '@nova/shared';
import { api, errorMessage, QueryRegistry } from '../core/api';
import { I18n } from '../core/i18n';
import { refusal } from './campaign-dialog';
import { Flash } from './flash';
import { Icon } from './icons';
import { nowSignal } from './lead-bits';
import { localDay } from './plan-bits';
import { Notice } from './ui';

/** Gives a client more time on a reservation: a new last day, and why. */
@Component({
  selector: 'nv-extend-reservation',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CdkTrapFocus, FormsModule, Icon, Notice],
  template: `
    <div class="nv-dialog-backdrop fixed inset-0 z-50" aria-hidden="true" (click)="closed.emit()"></div>
    <div class="pointer-events-none fixed inset-0 z-50 grid grid-cols-1 place-items-center p-4">
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="extend-title"
        cdkTrapFocus
        [cdkTrapFocusAutoCapture]="true"
        (keydown.escape)="$event.stopPropagation(); closed.emit()"
        class="nv-dialog pointer-events-auto max-h-[92dvh] w-[440px] max-w-full overflow-y-auto rounded-[16px] bg-surface p-6 text-start whitespace-normal shadow-xl max-sm:p-4"
      >
        <div class="mb-1 flex items-center gap-3">
          <h2 id="extend-title" class="m-0 flex-1 text-lg leading-7 font-semibold">{{ i.t('reserve.extendTitle', { unit: unit() }) }}</h2>
          <button type="button" class="-me-2 grid h-11 w-11 cursor-pointer place-items-center rounded-lg border-0 bg-transparent text-ink hover:bg-sunken" [attr.aria-label]="i.t('common.close')" (click)="closed.emit()"><nv-icon name="x" /></button>
        </div>
        <p class="m-0 mb-4 text-sm text-ink-muted">{{ i.t(expiresOn() < today ? 'reserve.nowEnded' : 'reserve.now', { day: day(expiresOn()) }) }}</p>
        <form class="flex flex-col gap-4" (submit)="$event.preventDefault(); $event.stopPropagation(); save()">
          <label class="field">{{ i.t('reserve.newDay') }}<input class="input" name="until" type="date" cdkFocusInitial [min]="min" [max]="max" [(ngModel)]="until" /></label>
          <label class="field">{{ i.t('reserve.reason') }}<input class="input" name="reason" maxlength="500" [(ngModel)]="reason" /></label>
          @if (error()) {
            <nv-notice tone="error">{{ error() }}</nv-notice>
          }
          <div class="flex justify-end gap-2">
            <button type="button" class="btn btn-secondary" (click)="closed.emit()">{{ i.t('common.cancel') }}</button>
            <button type="submit" class="btn btn-primary" [disabled]="busy()">{{ i.t('reserve.extend') }}</button>
          </div>
        </form>
      </section>
    </div>
  `,
})
export class ExtendReservation {
  protected readonly i = inject(I18n);
  private readonly registry = inject(QueryRegistry);
  private readonly flash = inject(Flash);
  readonly dealId = input.required<string>();
  readonly unit = input.required<string>();
  readonly expiresOn = input.required<string>();
  readonly saved = output<void>();
  readonly closed = output<void>();
  protected readonly today = localDay();
  protected readonly min = dayAfter(this.today, 1);
  protected readonly max = dayAfter(this.today, RESERVATION_MAX_DAYS);
  protected readonly until = signal('');
  protected readonly reason = signal('');
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected day = (d: string) => fmtDay(d, this.i.locale);

  ngOnInit() {
    // A week more, from its last day or from today once that has passed.
    this.until.set(dayAfter(this.expiresOn() > this.today ? this.expiresOn() : this.today, 7));
  }

  protected async save() {
    const err = (k: string) => this.error.set(this.i.t(`reserve.err.${k}`, { n: RESERVATION_MAX_DAYS }));
    if (!this.until() || this.until() < this.min) return err('EXTEND_PAST');
    if (this.until() > this.max) return err('EXTEND_FAR');
    if (this.reason().trim().length < 3) return err('reason');
    this.busy.set(true);
    this.error.set('');
    try {
      await api.deals.extend(this.dealId(), { until: this.until(), reason: this.reason().trim() });
      this.registry.invalidate('lead', 'deals');
      this.flash.show(this.i.t('reserve.extended', { unit: this.unit(), day: this.day(this.until()) }));
      this.saved.emit();
      this.closed.emit();
    } catch (e) {
      const code = refusal(e);
      if (code && this.i.raw(`reserve.err.${code}`)) err(code);
      else this.error.set(errorMessage(e));
    } finally {
      this.busy.set(false);
    }
  }
}

/** When a live reservation ends, in words and colour, with Extend for the people who may. */
@Component({
  selector: 'nv-reservation-end',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ExtendReservation],
  host: { class: 'inline-flex flex-wrap items-center gap-x-2 gap-y-1' },
  template: `
    <span class="chip whitespace-nowrap" [class]="tone()">{{ label() }}</span>
    @if (canExtend()) {
      <button type="button" class="link min-h-8 text-[13px] max-sm:min-h-11" [attr.aria-label]="i.t('reserve.extendTitle', { unit: unit() })" (click)="open.set(true)">{{ i.t('reserve.extend') }}</button>
    }
    @if (open()) {
      <nv-extend-reservation [dealId]="dealId()" [unit]="unit()" [expiresOn]="expiresOn()" (saved)="extended.emit()" (closed)="open.set(false)" />
    }
  `,
})
export class ReservationEnd {
  protected readonly i = inject(I18n);
  readonly dealId = input.required<string>();
  readonly unit = input.required<string>();
  readonly expiresOn = input.required<string>();
  readonly canExtend = input(false);
  readonly extended = output<void>();
  protected readonly open = signal(false);
  private readonly now = nowSignal(60_000);
  private readonly today = computed(() => new Date(this.now()).toLocaleDateString('en-CA'));
  private readonly state = computed(() => reservationState({ kind: 'RESERVATION', financeStatus: 'IN_REVIEW', expiresOn: this.expiresOn() }, this.today()));
  protected readonly tone = computed(() => {
    const s = this.state();
    return s === 'ENDED' ? 'bg-urgent-soft! text-urgent!' : s === 'ENDING' ? 'bg-clock-soft! text-clock-ink!' : '';
  });
  protected readonly label = computed(() => {
    if (this.expiresOn() === this.today()) return this.i.t('reserve.endsToday');
    return this.i.t(this.state() === 'ENDED' ? 'reserve.ended' : 'reserve.ends', { day: fmtDay(this.expiresOn(), this.i.locale) });
  });
}

import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { fmtPercent, parsePercent, type RateInput, type ShareRole, type TeamRates } from '@nova/shared';
import { api, QueryRegistry } from '../../core/api';
import { Session } from '../../core/session';
import { Select, type SelectOption } from '../../ui/select';
import { Notice } from '../../ui/ui';
import { Books, today } from './books';
import { COMMISSION_KEYS } from './commissions';

/** Whose percentage changes: a role's, one person's, a person still to pick, or a person's on one deal. */
export interface RateTarget {
  role?: ShareRole;
  userId?: string;
  people?: boolean;
  dealId?: string;
  /** Take their own percentage off. */
  back?: boolean;
}

/** Asks for a new percentage. The CEO's counts at once, and the GM's goes to the CEO. */
@Component({
  selector: 'nv-rate-form',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Notice, Select],
  host: { class: 'block' },
  template: `
    <form class="flex flex-col gap-3 rounded-lg bg-sunken p-4" (submit)="$event.preventDefault(); save()">
      <div class="flex flex-wrap gap-3">
        @if (target().people) {
          <label class="field flex-[1_1_220px]">{{ i.t('fin.com.team.person') }}<nv-select [placeholder]="i.t('admin.choose')" [options]="names()" [value]="person()" (valueChange)="person.set($event)" /></label>
        }
        @if (!target().back) {
          <label class="field w-64 max-sm:w-full">{{ i.t('fin.com.team.percent') }}<input class="input" dir="ltr" inputmode="decimal" [value]="percent()" (input)="percent.set(val($event))" /></label>
        }
        @if (!target().dealId) {
          <label class="field w-48">{{ i.t('fin.com.team.from') }}<input class="input" type="date" [value]="day()" (input)="day.set(val($event))" /></label>
        }
        <label class="field flex-[1_1_220px]">{{ i.t('fin.com.team.reason') }}<input class="input" maxlength="300" [value]="reason()" (input)="reason.set(val($event))" /></label>
      </div>
      @if (!target().dealId) {
        <p class="m-0 text-[13px] text-ink-muted">{{ i.t('fin.com.team.olderStay') }}</p>
      }
      @if (error()) {
        <nv-notice tone="error">{{ error() }}</nv-notice>
      }
      <div class="flex gap-2">
        <button type="submit" class="btn btn-primary" [disabled]="busy()">{{ i.t(ceo ? (target().back ? 'fin.com.team.back' : 'common.save') : 'fin.com.team.ask') }}</button>
        <button type="button" class="btn btn-ghost" (click)="cancel.emit()">{{ i.t('common.cancel') }}</button>
      </div>
    </form>
  `,
})
export class RateForm {
  protected readonly b = inject(Books);
  protected readonly i = this.b.i;
  private readonly registry = inject(QueryRegistry);
  protected readonly ceo = inject(Session).has('CEO');
  readonly target = input.required<RateTarget>();
  readonly now = input.required<number | null>();
  readonly everyone = input<TeamRates['everyone']>([]);
  readonly done = output<string>();
  readonly cancel = output<void>();
  protected readonly names = computed<SelectOption[]>(() => this.everyone().map((p) => ({ value: p.id, label: `${p.name} (${this.i.t(`roles.${p.role}`)})` })));
  protected readonly person = signal('');
  protected readonly percent = signal('');
  protected readonly day = signal(today());
  protected readonly reason = signal('');
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected val = (e: Event) => (e.target as HTMLInputElement).value;

  constructor() {
    effect(() => {
      this.target();
      const now = this.now();
      untracked(() => this.percent.set(now === null ? '' : fmtPercent(now)));
    });
  }

  protected async save() {
    const need = (k: string) => this.error.set(this.i.t(`fin.com.team.need.${k}`));
    const t = this.target();
    const userId = t.people ? this.person() : t.userId;
    if (t.people && !userId) return need('person');
    const percent = t.back ? null : /^[0٠]+[%٪]?$/.test(this.percent().trim()) ? 0 : parsePercent(this.percent());
    if (percent === null && !t.back) return need('percent');
    if (!t.dealId && !this.day()) return need('day');
    const reason = this.reason().trim();
    if (reason.length < 3) return need('reason');
    const input: RateInput = { percent, reason, ...(t.role ? { role: t.role } : { userId }), ...(t.dealId ? { dealId: t.dealId } : { startsOn: this.day() }) };
    this.busy.set(true);
    this.error.set('');
    try {
      const { status } = await api.finance.changeRate(input);
      this.registry.invalidate(...COMMISSION_KEYS);
      this.done.emit(status);
    } catch (e) {
      this.error.set(this.b.error(e));
    } finally {
      this.busy.set(false);
    }
  }
}

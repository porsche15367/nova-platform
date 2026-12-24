import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { evenPlan, fmtPercent, parsePercent, PLAN_TOTAL, planProblem, planTotal, type PlanStep } from '@nova/shared';
import { I18n } from '../core/i18n';
import { Icon } from './icons';
import { Select, type SelectOption } from './select';

interface Row {
  key: number;
  percent: string;
  by: 'months' | 'date';
  months: string;
  date: string;
}
let nextKey = 0;
const rowOf = (s: PlanStep): Row => ({ key: nextKey++, percent: fmtPercent(s.percent), by: s.date ? 'date' : 'months', months: s.date ? '' : String(s.months ?? 0), date: s.date ?? '' });

/** The payments of a plan: a filler for equal payments, then every payment, each one editable. The form around it calls read(). */
@Component({
  selector: 'nv-plan-steps',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon, Select],
  host: { class: 'flex flex-col gap-3' },
  template: `
    <fieldset class="m-0 flex min-w-0 flex-wrap items-end gap-2 rounded-lg border-0 bg-sunken p-3">
      <legend class="sr-only">{{ i.t('plans.quick') }}</legend>
      <div class="w-full text-[13px] font-medium" aria-hidden="true">{{ i.t('plans.quick') }}</div>
      <label class="field w-28">{{ i.t('plans.down') }}<input class="input" dir="ltr" inputmode="decimal" [value]="down()" (input)="down.set(val($event))" /></label>
      <label class="field w-28">{{ i.t('plans.count') }}<input class="input" dir="ltr" inputmode="numeric" [value]="count()" (input)="count.set(val($event))" /></label>
      <div class="field w-32"><span>{{ i.t('plans.every') }}</span><nv-select [ariaLabel]="i.t('plans.every')" [options]="everyOptions" [value]="every()" (valueChange)="every.set($event)" /></div>
      <button type="button" class="btn btn-secondary" [disabled]="!filler()" (click)="fill()">{{ i.t('plans.fill') }}</button>
    </fieldset>
    <fieldset class="m-0 flex min-w-0 flex-col gap-2 border-0 p-0">
      <legend class="p-0 pb-1 text-[13px] font-medium">{{ i.t('plans.payments') }}</legend>
      <div class="flex max-h-80 flex-col gap-2 overflow-y-auto p-0.5">
        @for (r of rows(); track r.key; let n = $index) {
          <div class="flex items-center gap-2 max-sm:flex-wrap">
            <span class="tabular w-7 shrink-0 text-end text-[13px] text-ink-muted">{{ n + 1 }}</span>
            <span class="relative w-20 shrink-0">
              <input class="input w-full pe-6 text-end" dir="ltr" inputmode="decimal" [attr.aria-label]="i.t('plans.percent') + ' ' + (n + 1)" [value]="r.percent" (input)="set(r.key, { percent: val($event) })" />
              <span class="pointer-events-none absolute end-2 top-1/2 -translate-y-1/2 text-ink-muted" aria-hidden="true">%</span>
            </span>
            <nv-select class="min-w-0 flex-1 max-sm:basis-28" [ariaLabel]="i.t('plans.when') + ' ' + (n + 1)" [options]="byOptions" [value]="r.by" (valueChange)="setBy(r.key, $event)" />
            @if (r.by === 'months') {
              <input class="input w-36 shrink-0 max-sm:order-last" dir="ltr" inputmode="numeric" [attr.aria-label]="i.t('plans.months') + ' ' + (n + 1)" [value]="r.months" (input)="set(r.key, { months: val($event) })" />
            } @else {
              <input class="input w-36 shrink-0 max-sm:order-last" type="date" [attr.aria-label]="i.t('plans.date') + ' ' + (n + 1)" [value]="r.date" (input)="set(r.key, { date: val($event) })" />
            }
            <button type="button" class="grid h-10 w-9 shrink-0 cursor-pointer place-items-center rounded-lg border-0 bg-transparent text-ink-muted hover:bg-sunken" [attr.aria-label]="i.t('plans.removePayment', { n: n + 1 })" (click)="drop(r.key)"><nv-icon name="x" /></button>
          </div>
        }
      </div>
      <div class="flex flex-wrap items-center justify-between gap-3">
        <button type="button" class="link py-2" (click)="add()">+ {{ i.t('plans.addPayment') }}</button>
        <span class="tabular text-[13px]" aria-live="polite">
          <b>{{ i.t('plans.total', { p: pct(total()) }) }}</b>
          @if (total() < full) {
            <span class="text-ink-muted"> · {{ i.t('plans.left', { p: pct(full - total()) }) }}</span>
          } @else if (total() > full) {
            <span class="text-urgent"> · {{ i.t('plans.over', { p: pct(total() - full) }) }}</span>
          }
        </span>
      </div>
    </fieldset>
  `,
})
export class PlanSteps {
  protected readonly i = inject(I18n);
  /** What the editor starts from; a new array starts it again. */
  readonly initial = input<PlanStep[]>([]);
  protected readonly full = PLAN_TOTAL;
  protected readonly pct = fmtPercent;
  protected readonly rows = signal<Row[]>([]);
  protected readonly down = signal('');
  protected readonly count = signal('');
  protected readonly every = signal('3');
  protected val = (e: Event) => (e.target as HTMLInputElement).value;
  protected readonly byOptions: SelectOption[] = [
    { value: 'months', label: this.i.t('plans.byMonths') },
    { value: 'date', label: this.i.t('plans.byDate') },
  ];
  protected readonly everyOptions: SelectOption[] = ['1', '3', '6', '12'].map((n) => ({ value: n, label: this.i.t(`plans.everyN.m${n}`) }));
  protected readonly total = computed(() => this.rows().reduce((n, r) => n + (parsePercent(r.percent) ?? 0), 0));
  protected readonly filler = computed(() => {
    const down = this.down().trim() ? parsePercent(this.down()) : 0;
    const count = Number(this.count());
    if (down === null || !Number.isInteger(count) || count < 1) return null;
    const steps = evenPlan(down, count, Number(this.every()));
    return planProblem(steps) ? null : steps;
  });

  constructor() {
    effect(() => {
      const steps = this.initial();
      untracked(() => this.rows.set(steps.length ? steps.map(rowOf) : [rowOf({ percent: 500, months: 0, date: null })]));
    });
  }

  /** The payments as typed, or the key of what is wrong with them. */
  read(): { steps: PlanStep[] } | { error: string } {
    const steps: PlanStep[] = [];
    for (const r of this.rows()) {
      const percent = parsePercent(r.percent);
      const months = r.by === 'months' && /^\d{1,3}$/.test(r.months.trim()) ? Number(r.months) : null;
      const date = r.by === 'date' ? r.date || null : null;
      if (!percent || (months === null && !date)) return { error: 'step' };
      steps.push({ percent, months, date });
    }
    const error = planProblem(steps);
    return error ? { error } : { steps };
  }

  protected fill() {
    const steps = this.filler();
    if (steps) this.rows.set(steps.map(rowOf));
  }
  protected set(key: number, patch: Partial<Row>) {
    this.rows.update((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  }
  protected setBy(key: number, by: string) {
    this.set(key, { by: by as Row['by'] });
  }
  protected add() {
    const left = PLAN_TOTAL - planTotal(this.rows().map((r) => ({ percent: parsePercent(r.percent) ?? 0, months: 0, date: null })));
    this.rows.update((rs) => [...rs, { key: nextKey++, percent: left > 0 ? fmtPercent(left) : '', by: 'months', months: '', date: '' }]);
  }
  protected drop(key: number) {
    this.rows.update((rs) => rs.filter((r) => r.key !== key));
  }
}

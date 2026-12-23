import { ChangeDetectionStrategy, Component, inject, model } from '@angular/core';
import { Select } from '../../ui/select';
import { Books } from './books';

export interface MonthRange {
  from: string;
  to: string;
}

/** From one month to another. Picking a month past the other end moves that end along. */
@Component({
  selector: 'nv-month-range',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Select],
  host: { class: 'flex flex-wrap gap-3' },
  template: `
    <label class="field w-44">{{ b.i.t('fin.from') }}<nv-select [options]="b.months()" [value]="range().from" (valueChange)="range.set({ from: $event, to: range().to < $event ? $event : range().to })" /></label>
    <label class="field w-44">{{ b.i.t('fin.to') }}<nv-select [options]="b.months()" [value]="range().to" (valueChange)="range.set({ to: $event, from: range().from > $event ? $event : range().from })" /></label>
  `,
})
export class MonthRangePicker {
  protected readonly b = inject(Books);
  readonly range = model.required<MonthRange>();
}

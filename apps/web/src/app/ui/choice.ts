import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import type { SelectOption } from './select';

let ids = 0;

/** A short question answered with one tap: all the answers are in sight. Radio buttons underneath, so the arrow keys work. */
@Component({
  selector: 'nv-choice',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    <fieldset class="m-0 min-w-0 border-0 p-0">
      <legend class="mb-2 p-0 text-[13px] font-medium">{{ legend() }}</legend>
      <div class="flex flex-wrap gap-2">
        @for (o of options(); track o.value) {
          <label
            class="inline-flex min-h-10 cursor-pointer items-center rounded-lg border px-3 py-1.5 text-[13px] font-semibold has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-action max-sm:min-h-11"
            [class]="value() === o.value ? 'border-action bg-action text-action-ink' : 'border-line-strong bg-surface text-ink hover:bg-sunken'"
          >
            <input type="radio" class="sr-only" [name]="name" [value]="o.value" [checked]="value() === o.value" (change)="valueChange.emit(o.value)" />
            {{ o.label }}
          </label>
        }
      </div>
    </fieldset>
  `,
})
export class Choice {
  readonly legend = input.required<string>();
  readonly options = input.required<SelectOption[]>();
  readonly value = input('');
  readonly valueChange = output<string>();
  protected readonly name = `nv-choice-${++ids}`;
}

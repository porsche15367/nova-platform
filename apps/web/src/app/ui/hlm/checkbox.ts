import type { BooleanInput } from '@angular/cdk/coercion';
import { booleanAttribute, ChangeDetectionStrategy, Component, computed, forwardRef, input, linkedSignal, output } from '@angular/core';
import { type ControlValueAccessor, NG_VALUE_ACCESSOR } from '@angular/forms';
import { BrnCheckbox } from '@spartan-ng/brain/checkbox';
import type { ClassValue } from 'cn';
import { hlm } from './utils';

/** spartan/ui checkbox, helm layer (from the spartan CLI template, Nova tokens, inline check icon). Works with ngModel. */
@Component({
  selector: 'hlm-checkbox',
  imports: [BrnCheckbox],
  providers: [{ provide: NG_VALUE_ACCESSOR, useExisting: forwardRef(() => HlmCheckbox), multi: true }],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'contents peer',
    'data-slot': 'checkbox',
    '[attr.aria-label]': 'null',
    '[attr.aria-labelledby]': 'null',
    '[attr.data-disabled]': 'isDisabled() ? "" : null',
  },
  template: `
    <brn-checkbox
      [id]="inputId()"
      [class]="cls()"
      [checked]="checked()"
      [disabled]="isDisabled()"
      [aria-label]="ariaLabel()"
      [aria-labelledby]="ariaLabelledby()"
      (checkedChange)="change($event)"
      (touched)="onTouched?.()"
    >
      @if (checked()) {
        <svg class="spartan-checkbox-indicator" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 6 9 17l-5-5" /></svg>
      }
    </brn-checkbox>
  `,
})
export class HlmCheckbox implements ControlValueAccessor {
  readonly userClass = input<ClassValue>('', { alias: 'class' });
  readonly inputId = input<string | null>(null);
  readonly ariaLabel = input<string | null>(null, { alias: 'aria-label' });
  readonly ariaLabelledby = input<string | null>(null, { alias: 'aria-labelledby' });
  readonly checkedInput = input<boolean, BooleanInput>(false, { alias: 'checked', transform: booleanAttribute });
  readonly checked = linkedSignal(this.checkedInput);
  readonly checkedChange = output<boolean>();
  readonly disabled = input<boolean, BooleanInput>(false, { transform: booleanAttribute });
  protected readonly isDisabled = linkedSignal(this.disabled);
  protected readonly cls = computed(() => hlm('spartan-checkbox peer shrink-0', this.userClass()));

  private onChange?: (v: boolean) => void;
  protected onTouched?: () => void;

  protected change(value: boolean) {
    if (this.isDisabled()) return;
    this.checked.set(value);
    this.checkedChange.emit(value);
    this.onChange?.(value);
  }

  writeValue(value: boolean) {
    this.checked.set(!!value);
  }
  registerOnChange(fn: (v: boolean) => void) {
    this.onChange = fn;
  }
  registerOnTouched(fn: () => void) {
    this.onTouched = fn;
  }
  setDisabledState(d: boolean) {
    this.isDisabled.set(d);
  }
}

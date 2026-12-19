import { ChangeDetectionStrategy, Component, computed, forwardRef, input, output, signal } from '@angular/core';
import { type ControlValueAccessor, NG_VALUE_ACCESSOR } from '@angular/forms';
import { HlmSelectImports } from './hlm/select';

export interface SelectOption {
  value: string;
  label: string;
  /** Options with a group are listed under its heading (e.g. companies by sector). */
  group?: string;
}

/**
 * Nova's dropdown: a spartan/ui select with a list of options. Works with ngModel and forms,
 * or with [value] and (valueChange). An empty value shows the placeholder.
 */
@Component({
  selector: 'nv-select',
  imports: [...HlmSelectImports],
  providers: [{ provide: NG_VALUE_ACCESSOR, useExisting: forwardRef(() => Select), multi: true }],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    <hlm-select [value]="current()" (valueChange)="pick($event)" [itemToString]="labelOf" [disabled]="off()">
      <hlm-select-trigger [class]="triggerClass()" [ariaLabel]="ariaLabel()">
        <hlm-select-value [placeholder]="shown()" />
      </hlm-select-trigger>
      <hlm-select-content *hlmSelectPortal>
        @for (o of options(); track o.value; let n = $index) {
          @if (o.group && o.group !== options()[n - 1]?.group) {
            <div class="px-2.5 pt-2 pb-1 text-[11px] font-semibold tracking-wide text-ink-muted uppercase" role="presentation">{{ o.group }}</div>
          }
          <hlm-select-item [value]="o.value">{{ o.label }}</hlm-select-item>
        }
      </hlm-select-content>
    </hlm-select>
  `,
})
export class Select implements ControlValueAccessor {
  readonly options = input.required<SelectOption[]>();
  readonly placeholder = input('');
  readonly ariaLabel = input<string | null>(null);
  readonly compact = input(false);
  readonly value = input<string | null | undefined>(undefined);
  readonly disabled = input(false);
  readonly valueChange = output<string>();

  private readonly written = signal<string | null | undefined>(undefined);
  private readonly cva = signal(false);
  private readonly cvaDisabled = signal(false);
  /** With ngModel the form owns the value; otherwise [value] does, falling back to the last pick. */
  protected readonly current = computed(() => (this.cva() ? this.written() : (this.value() ?? this.written())) ?? '');
  /** The empty option ("All") doubles as the placeholder, since an empty value counts as none chosen. */
  protected readonly shown = computed(() => this.placeholder() || this.options().find((o) => o.value === '')?.label || '');
  protected readonly off = computed(() => this.disabled() || this.cvaDisabled());
  protected readonly triggerClass = computed(() => (this.compact() ? 'h-8 w-full text-xs' : 'w-full'));
  protected readonly labelOf = (v: string) => this.options().find((o) => o.value === v)?.label ?? v;

  /** The chosen value, for templates that read it through a #ref. */
  get selected() {
    return this.current();
  }

  private onChange?: (v: string) => void;
  private onTouched?: () => void;

  protected pick(v: string | null | undefined) {
    const next = v ?? '';
    this.written.set(next);
    this.onChange?.(next);
    this.onTouched?.();
    this.valueChange.emit(next);
  }

  writeValue(v: string | null) {
    this.written.set(v ?? '');
  }
  registerOnChange(fn: (v: string) => void) {
    this.cva.set(true);
    this.onChange = fn;
  }
  registerOnTouched(fn: () => void) {
    this.onTouched = fn;
  }
  setDisabledState(d: boolean) {
    this.cvaDisabled.set(d);
  }
}

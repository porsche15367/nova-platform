import { ChangeDetectionStrategy, Component, Directive, inject, input } from '@angular/core';
import { BrnPopover, BrnPopoverContent, provideBrnPopoverConfig, provideBrnPopoverDefaultOptions } from '@spartan-ng/brain/popover';
import {
  BrnSelect,
  BrnSelectContent,
  BrnSelectItem,
  BrnSelectList,
  BrnSelectScrollDown,
  BrnSelectScrollUp,
  BrnSelectTrigger,
  BrnSelectValue,
} from '@spartan-ng/brain/select';
import type { ClassValue } from 'cn';
import { classes, hlm } from './utils';

/*
 * spartan/ui select, helm layer (copied from the spartan CLI templates and styled with Nova's tokens).
 * Icons are inline SVG so the app needs no icon package.
 */

@Directive({
  selector: 'hlm-select',
  providers: [provideBrnPopoverConfig({ align: 'start', sideOffset: 6 }), provideBrnPopoverDefaultOptions({ role: null })],
  hostDirectives: [
    { directive: BrnSelect, inputs: ['disabled', 'value', 'isItemEqualToValue', 'itemToString'], outputs: ['valueChange'] },
    { directive: BrnPopover, inputs: ['align', 'sideOffset'], outputs: ['stateChanged', 'closed'] },
  ],
  host: { 'data-slot': 'select' },
})
export class HlmSelect {
  constructor() {
    classes(() => 'block');
  }
}

@Component({
  selector: 'hlm-select-trigger',
  imports: [BrnSelectTrigger],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <button brnSelectTrigger type="button" [id]="buttonId()" [class]="cls()" [attr.aria-label]="ariaLabel()" data-slot="select-trigger">
      <ng-content />
      <svg class="spartan-select-trigger-icon ms-auto" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
    </button>
  `,
  host: { class: 'block' },
})
export class HlmSelectTrigger {
  private static id = 0;
  readonly userClass = input<ClassValue>('', { alias: 'class' });
  readonly ariaLabel = input<string | null>(null);
  readonly buttonId = input(`hlm-select-trigger-${HlmSelectTrigger.id++}`);
  protected cls() {
    return hlm('spartan-select-trigger', this.userClass());
  }
}

@Directive({
  selector: 'hlm-select-value',
  hostDirectives: [{ directive: BrnSelectValue, inputs: ['placeholder'] }],
  host: { '[attr.data-slot]': '!hidden() ? "select-value" : null' },
})
export class HlmSelectValue {
  protected readonly hidden = inject(BrnSelectValue).hidden;
  constructor() {
    classes(() => 'truncate data-hidden:hidden');
  }
}

/** Put on an ng-template: `<hlm-select-content *hlmSelectPortal>`. */
@Directive({
  selector: '[hlmSelectPortal]',
  hostDirectives: [{ directive: BrnPopoverContent, inputs: ['context', 'class'] }],
})
export class HlmSelectPortal {}

@Component({
  selector: 'hlm-select-scroll-up',
  changeDetection: ChangeDetectionStrategy.OnPush,
  hostDirectives: [BrnSelectScrollUp],
  template: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m18 15-6-6-6 6" /></svg>`,
})
export class HlmSelectScrollUp {
  constructor() {
    classes(() => 'spartan-select-scroll-button sticky top-0 w-full data-hidden:hidden');
  }
}

@Component({
  selector: 'hlm-select-scroll-down',
  changeDetection: ChangeDetectionStrategy.OnPush,
  hostDirectives: [BrnSelectScrollDown],
  template: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>`,
})
export class HlmSelectScrollDown {
  constructor() {
    classes(() => 'spartan-select-scroll-button sticky bottom-0 w-full data-hidden:hidden');
  }
}

@Component({
  selector: 'hlm-select-content',
  imports: [HlmSelectScrollUp, HlmSelectScrollDown, BrnSelectList],
  changeDetection: ChangeDetectionStrategy.OnPush,
  hostDirectives: [BrnSelectContent],
  template: `
    <hlm-select-scroll-up />
    <div brnSelectList class="flex flex-col p-1"><ng-content /></div>
    <hlm-select-scroll-down />
  `,
})
export class HlmSelectContent {
  constructor() {
    classes(() => 'spartan-select-content relative flex w-(--brn-select-width) overflow-x-hidden overflow-y-auto');
  }
}

@Component({
  selector: 'hlm-select-item',
  changeDetection: ChangeDetectionStrategy.OnPush,
  hostDirectives: [{ directive: BrnSelectItem, inputs: ['id', 'disabled', 'value'] }],
  host: { 'data-slot': 'select-item' },
  template: `
    <ng-content />
    @if (active()) {
      <svg class="spartan-select-item-indicator" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 6 9 17l-5-5" /></svg>
    }
  `,
})
export class HlmSelectItem {
  protected readonly active = inject(BrnSelectItem).active;
  constructor() {
    classes(() => 'spartan-select-item relative flex w-full cursor-default items-center outline-hidden select-none');
  }
}

export const HlmSelectImports = [
  HlmSelect,
  HlmSelectTrigger,
  HlmSelectValue,
  HlmSelectPortal,
  HlmSelectContent,
  HlmSelectItem,
] as const;

import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { I18n } from '../core/i18n';

/**
 * Latin runs inside Arabic text: names, numbers, budgets, ranges and unit codes, taken whole
 * ("Bell 34452", "Budget 4–6M, unit V-147") so they read left to right as one piece.
 */
const LATIN_RUN = /([A-Za-z0-9](?:[A-Za-z0-9 .,:/+–\-]*[A-Za-z0-9])?)/g;
export function ltrParts(text: string): Array<{ t: string; ltr: boolean }> {
  return text
    .split(LATIN_RUN)
    .filter((t) => t !== '')
    .map((t) => ({ t, ltr: /^[A-Za-z0-9]/.test(t) }));
}

/** Text with its Latin runs isolated in Arabic. No whitespace is added between the pieces. */
@Component({
  selector: 'nv-bidi',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'contents' },
  // Kept on one line on purpose: any whitespace here would show up between the pieces.
  template: `@for (p of parts(); track $index) {@if (p.ltr) {<bdi dir="ltr">{{ p.t }}</bdi>} @else {<span>{{ p.t }}</span>}}`,
})
export class BidiText {
  private readonly i = inject(I18n);
  readonly text = input.required<string>();
  protected readonly parts = computed(() => (this.i.dir === 'rtl' ? ltrParts(this.text()) : [{ t: this.text(), ltr: false }]));
}

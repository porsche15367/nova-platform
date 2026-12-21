import { ChangeDetectionStrategy, Component, inject, Injectable, signal } from '@angular/core';
import { I18n } from '../core/i18n';
import { Icon } from './icons';

/** A short "done" message at the bottom of the screen, e.g. "Moved to Rania Fouad". */
@Injectable({ providedIn: 'root' })
export class Flash {
  readonly text = signal<string | null>(null);
  private timer?: ReturnType<typeof setTimeout>;

  show(text: string, ms = 5000) {
    this.text.set(text);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.text.set(null), ms);
  }
  hide() {
    clearTimeout(this.timer);
    this.text.set(null);
  }
}

@Component({
  selector: 'nv-flash',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon],
  template: `
    <div role="status" aria-live="polite" class="pointer-events-none fixed inset-x-0 bottom-6 z-[60] flex justify-center px-4">
      @if (f.text(); as t) {
        <div class="nv-menu pointer-events-auto flex max-w-[480px] items-center gap-3 rounded-[12px] bg-ink px-4 py-3 text-sm font-medium text-surface shadow-lg">
          <nv-icon name="check" />
          <span class="min-w-0 flex-1">{{ t }}</span>
          <button type="button" class="grid h-8 w-8 cursor-pointer place-items-center rounded-md border-0 bg-transparent text-surface/80 hover:text-surface" [attr.aria-label]="i.t('common.close')" (click)="f.hide()">
            <nv-icon name="x" [size]="16" />
          </button>
        </div>
      }
    </div>
  `,
})
export class FlashHost {
  protected readonly f = inject(Flash);
  protected readonly i = inject(I18n);
}

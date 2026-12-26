import { inject, signal } from '@angular/core';
import { Flash } from '../ui/flash';
import { hrMessage } from './hr';
import { I18n } from './i18n';

/** A panel's saves: one at a time, with a word when it worked and the refusal when it did not. Call while constructing. */
export function saver() {
  const i = inject(I18n);
  const flash = inject(Flash);
  const busy = signal(false);
  const error = signal('');
  return {
    busy,
    error,
    /** True when it was saved. */
    async run(fn: () => Promise<unknown>, ok: string): Promise<boolean> {
      if (busy()) return false;
      busy.set(true);
      error.set('');
      try {
        await fn();
        flash.show(ok);
        return true;
      } catch (e) {
        error.set(hrMessage(i, e));
        return false;
      } finally {
        busy.set(false);
      }
    },
  };
}

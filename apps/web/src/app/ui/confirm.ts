import { ChangeDetectionStrategy, Component, inject, Injectable, signal } from '@angular/core';
import { BrnDialogDescription, BrnDialogService, BrnDialogTitle, injectBrnDialogContext } from '@spartan-ng/brain/dialog';
import { firstValueFrom } from 'rxjs';
import { I18n } from '../core/i18n';

export interface ConfirmOptions {
  title: string;
  /** What will happen, in a sentence or two. */
  body?: string;
  /** The button that goes ahead, e.g. "Delete" or "Sign out". */
  confirm: string;
  /** The button that backs out. Defaults to "Cancel"; set it when "Cancel" would be confusing, e.g. cancelling a deal. */
  cancel?: string;
  /** Red button for anything that removes, ends or can't be undone. Focus starts on the back-out button, so a stray Enter does nothing harmful. */
  danger?: boolean;
  /** Ask for a reason too: the label of a required text box. The go-ahead button waits for at least 3 characters. */
  reasonLabel?: string;
}

type Ctx = ConfirmOptions & { close: (result?: boolean | string) => void };

/** The popup itself: a title, what will happen, and Cancel or go ahead. Escape or a click outside cancels. */
@Component({
  selector: 'nv-confirm-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BrnDialogTitle, BrnDialogDescription],
  host: { class: 'nv-dialog block w-[min(440px,calc(100vw-2rem))] rounded-[16px] border border-line bg-surface p-6 shadow-xl' },
  template: `
    <h2 brnDialogTitle class="m-0 text-lg leading-7 font-semibold">{{ c.title }}</h2>
    @if (c.body) {
      <p brnDialogDescription class="mt-2 mb-0 text-sm text-ink-muted">{{ c.body }}</p>
    }
    @if (c.reasonLabel) {
      <label class="field mt-4">
        {{ c.reasonLabel }}
        <textarea class="input min-h-20" maxlength="300" [value]="reason()" (input)="reason.set($any($event.target).value)"></textarea>
      </label>
    }
    <div class="mt-6 flex justify-end gap-2">
      <button type="button" class="btn btn-secondary" (click)="c.close(false)" [attr.data-autofocus]="c.danger ? '' : null">{{ c.cancel ?? i.t('common.cancel') }}</button>
      <button type="button" class="btn" [class]="c.danger ? 'btn-danger' : 'btn-primary'" [disabled]="!!c.reasonLabel && reason().trim().length < 3" (click)="c.close(c.reasonLabel ? reason().trim() : true)" [attr.data-autofocus]="c.danger ? null : ''">{{ c.confirm }}</button>
    </div>
  `,
})
export class ConfirmDialog {
  protected readonly i = inject(I18n);
  protected readonly c = injectBrnDialogContext<Ctx>();
  protected readonly reason = signal('');
}

/** Ask before anything that deletes, signs out or is hard to undo: `if (await confirm.ask({...}))`. */
@Injectable({ providedIn: 'root' })
export class Confirm {
  private readonly dialogs = inject(BrnDialogService);

  async ask(o: ConfirmOptions): Promise<boolean> {
    const ref = this.dialogs.open(ConfirmDialog, undefined, o, {
      role: 'alertdialog',
      backdropClass: 'nv-dialog-backdrop',
      autoFocus: '[data-autofocus]',
    });
    return (await firstValueFrom(ref.closed$)) === true;
  }

  /** Like ask, with a required reason. Resolves to the reason, or null when backed out. */
  async askReason(o: ConfirmOptions & { reasonLabel: string }): Promise<string | null> {
    const ref = this.dialogs.open(ConfirmDialog, undefined, o, {
      role: 'alertdialog',
      backdropClass: 'nv-dialog-backdrop',
      autoFocus: 'textarea',
    });
    const r = await firstValueFrom(ref.closed$);
    return typeof r === 'string' ? r : null;
  }
}

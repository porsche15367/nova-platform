import { ChangeDetectionStrategy, Component, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import type { LeaveItem } from '@nova/shared';
import { api, QueryRegistry } from '../../core/api';
import { hrMessage } from '../../core/hr';
import { I18n } from '../../core/i18n';
import { Flash } from '../../ui/flash';
import { Notice } from '../../ui/ui';

/** HR ends an approved leave early, or cancels it all. */
@Component({
  selector: 'nv-leave-cut',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, Notice],
  host: { class: 'mt-2 block', 'animate.enter': 'nv-enter' },
  template: `
    <form class="flex flex-col gap-3 rounded-lg border border-dashed border-line-strong p-4" (ngSubmit)="save()">
      <div class="font-semibold">{{ i.t('hr.time.cutTitle', { name: r().name }) }}</div>
      <div class="flex flex-wrap gap-3">
        @if (r().to > r().from) {
          <label class="field flex-[1_1_150px]">{{ i.t('hr.time.lastDay') }}<input class="input" type="date" name="last" [min]="r().from" [max]="r().to" [(ngModel)]="last" /></label>
        }
        <label class="field flex-[2_1_220px]">{{ i.t('hr.time.reason') }}<input class="input" name="why" required maxlength="300" dir="auto" [(ngModel)]="why" /></label>
      </div>
      @if (r().to > r().from) {
        <p class="m-0 text-[13px] text-ink-muted">{{ i.t('hr.time.cutHint') }}</p>
      }
      @if (error()) {
        <nv-notice tone="error">{{ error() }}</nv-notice>
      }
      <div class="flex flex-wrap gap-2">
        <button type="submit" class="btn btn-sm" [class]="last() ? 'btn-primary' : 'btn-danger'" [disabled]="busy() || why().trim().length < 2">{{ i.t(last() ? 'hr.time.cutSave' : 'hr.time.cutAll') }}</button>
        <button type="button" class="btn btn-ghost btn-sm" (click)="closed.emit()">{{ i.t('common.cancel') }}</button>
      </div>
    </form>
  `,
})
export class LeaveCut {
  protected readonly i = inject(I18n);
  private readonly flash = inject(Flash);
  private readonly registry = inject(QueryRegistry);
  readonly r = input.required<LeaveItem>();
  readonly closed = output<void>();
  protected readonly last = signal('');
  protected readonly why = signal('');
  protected readonly busy = signal(false);
  protected readonly error = signal('');

  protected async save() {
    this.busy.set(true);
    this.error.set('');
    try {
      await api.hr.cutLeave(this.r().id, { lastDay: this.last() || null, note: this.why().trim() });
      this.flash.show(this.i.t('hr.time.done'));
      this.registry.invalidate('leave-of', 'leave-upcoming', 'attendance', 'attendance-of');
      this.closed.emit();
    } catch (e) {
      this.error.set(hrMessage(this.i, e));
    } finally {
      this.busy.set(false);
    }
  }
}

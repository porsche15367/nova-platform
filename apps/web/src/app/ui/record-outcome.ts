import { ChangeDetectionStrategy, Component, inject, input, output } from '@angular/core';
import { CdkTrapFocus } from '@angular/cdk/a11y';
import type { LeadSummary } from '@nova/shared';
import { api, query } from '../core/api';
import { I18n } from '../core/i18n';
import { ActionForm } from './action-form';
import { Icon } from './icons';
import { LeadText } from './lead-bits';
import { BidiText } from './ltr';

/**
 * Record outcome as a centred dialog (laptop My leads). Shows who the client is, what they want and the salesman's own
 * last action above the form, so the outcome can be saved straight from the list without opening the lead.
 */
@Component({
  selector: 'nv-record-outcome',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CdkTrapFocus, ActionForm, BidiText, Icon],
  template: `
    @let l = lead();
    <div class="nv-dialog-backdrop fixed inset-0 z-50" aria-hidden="true" (click)="closed.emit()"></div>
    <div class="pointer-events-none fixed inset-0 z-50 grid grid-cols-1 place-items-center p-4">
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="record-title"
        cdkTrapFocus
        [cdkTrapFocusAutoCapture]="true"
        (keydown.escape)="$event.stopPropagation(); closed.emit()"
        class="nv-dialog pointer-events-auto flex max-h-[88dvh] w-[560px] max-w-full flex-col gap-4 overflow-y-auto rounded-[16px] bg-surface p-6 shadow-xl"
      >
        <!-- Pinned like the footer, so mid-scroll the salesman still sees which lead this is. -->
        <div class="sticky -top-6 z-10 -mx-6 -mt-6 flex items-start gap-3 border-b border-line bg-surface px-6 pt-6 pb-3">
          <div class="min-w-0 flex-1">
            <h2 id="record-title" class="m-0 text-lg leading-7 font-semibold">{{ i.t('leads.record') }} · <bdi>{{ l.client.name }}</bdi></h2>
            <p class="m-0 text-sm text-ink-muted">
              {{ txt.want(l) }}
              @if (l.budgetMin || l.budgetMax) {
                · <nv-bidi [text]="txt.budget(l)" />
              }
            </p>
          </div>
          <button type="button" class="-me-2 -mt-1 grid h-10 w-10 cursor-pointer place-items-center rounded-lg border-0 bg-transparent text-ink hover:bg-sunken" [attr.aria-label]="i.t('common.close')" (click)="closed.emit()">
            <nv-icon name="x" />
          </button>
        </div>
        <!-- Your last action: the context that lets the outcome be recorded without opening the lead. -->
        <div class="rounded-lg bg-sunken p-3">
          @if (!detail.data()) {
            <div class="h-5 w-48 animate-pulse rounded bg-line"></div>
          } @else if (detail.data()!.lastOwnAction; as own) {
            <div class="text-sm font-semibold">{{ i.t('leads.lastAction') }} · {{ i.t('actions.' + own.action) }}{{ own.lostReason ? ' · ' + i.t('lost.reasons.' + own.lostReason) : '' }}, {{ i.dt(own.createdAt) }}</div>
            @if (own.note) {
              <p class="m-0 mt-1 text-sm whitespace-pre-line text-ink-muted"><nv-bidi [text]="own.note" /></p>
            }
          } @else {
            <div class="text-sm font-semibold">{{ i.t('leads.lastAction') }}</div>
            <p class="m-0 mt-1 text-sm text-ink-muted">{{ i.t('leads.noOwnAction') }}</p>
          }
        </div>
        <nv-action-form [lead]="l" [dialog]="true" (saved)="saved.emit($event)" (cancel)="closed.emit()" />
      </section>
    </div>
  `,
})
export class RecordOutcome {
  protected readonly i = inject(I18n);
  protected readonly txt = inject(LeadText);
  readonly lead = input.required<LeadSummary>();
  readonly saved = output<string>();
  readonly closed = output<void>();
  protected readonly detail = query(() => ['lead', this.lead().id], (k) => api.leads.get(String(k[1])));
}

import { ChangeDetectionStrategy, Component, computed, inject, input, model } from '@angular/core';
import { fmtEgp, fmtPercent, parseEgp, type PaymentDetail, type PaymentInput } from '@nova/shared';
import { api, query } from '../../core/api';
import { Notice } from '../../ui/ui';
import { Books } from './books';

/** Which part of the commission a share comes from, and at what percentage. */
export const shareLine = (b: Books, s: { position: number; percent: number }) => b.i.t('fin.com.pay.part', { n: s.position + 1, p: fmtPercent(s.percent) });

/** Which shares of commission a payment to one of the team pays. Amounts are kept as typed, by share. */
@Component({
  selector: 'nv-pay-team',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Notice],
  host: { class: 'block' },
  template: `
    <fieldset class="m-0 flex flex-col gap-2 border-0 p-0">
      <legend class="mb-1 p-0 text-[13px] font-medium">{{ i.t('fin.com.pay.covers') }}</legend>
      @if (q.error() && !q.data()) {
        <nv-notice tone="error">{{ b.error(q.error()) }}</nv-notice>
      } @else if (!q.data()) {
        <p class="m-0 text-ink-muted">{{ i.t('common.loading') }}</p>
      }
      @for (r of rows(); track r.id) {
        <div class="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-line px-4 py-2">
          <label class="flex min-h-11 flex-[1_1_240px] cursor-pointer items-center gap-3">
            <input type="checkbox" class="h-5 w-5 accent-action" [checked]="covers()[r.id] !== undefined" (change)="type(r.id, covers()[r.id] === undefined ? egp(r.max) : '')" />
            <span class="min-w-0"><span class="block font-medium"><bdi>{{ r.unit }}</bdi> · <bdi>{{ r.clientName }}</bdi></span>
              <span class="block text-[13px] text-ink-muted">{{ line(r) }}</span></span>
          </label>
          <span class="flex items-center gap-2">
            <input class="input w-36 text-end" dir="ltr" inputmode="decimal" [attr.aria-label]="i.t('fin.amount') + ' ' + r.unit" [value]="covers()[r.id] ?? ''" (input)="type(r.id, val($event))" />
            <span class="tabular text-[13px] text-ink-muted">{{ i.t('fin.com.pay.ofShare', { total: egp(r.max) }) }}</span>
          </span>
        </div>
      } @empty {
        @if (q.data()) {
          <p class="m-0 text-ink-muted">{{ i.t('fin.com.pay.none') }}</p>
        }
      }
    </fieldset>
  `,
})
export class PayTeam {
  protected readonly b = inject(Books);
  protected readonly i = this.b.i;
  protected readonly egp = fmtEgp;
  readonly person = input.required<{ id: string }>();
  /** The payment being changed: what it already covers is free for it again. */
  readonly payment = input<PaymentDetail | null>(null);
  readonly covers = model.required<Record<string, string>>();
  protected val = (e: Event) => (e.target as HTMLInputElement).value;
  protected line = (s: Parameters<typeof shareLine>[1]) => shareLine(this.b, s);

  protected readonly q = query(() => ['fin-team-one', this.person().id], () => api.finance.teamOwedTo(this.person().id));
  protected readonly rows = computed(() => {
    const p = this.payment();
    const live = p?.status === 'PENDING' || p?.status === 'APPROVED';
    const own = new Map((live ? (p!.team?.shares ?? []) : []).map((s) => [s.id, s.paying]));
    return (this.q.data()?.shares ?? []).map((s) => ({ ...s, max: s.payable + (own.get(s.id) ?? 0) })).filter((r) => r.max > 0);
  });

  protected type(id: string, text: string) {
    const { [id]: _, ...rest } = this.covers();
    this.covers.set(text.trim() ? { ...rest, [id]: text } : rest);
  }

  /** What the server takes, or what is wrong. */
  read(): NonNullable<PaymentInput['team']> | string {
    const shares = [];
    for (const r of this.rows()) {
      const text = this.covers()[r.id];
      if (text === undefined) continue;
      const amount = parseEgp(text);
      if (!amount) return this.i.t('fin.com.pay.amount');
      if (amount > r.max) return this.i.t('fin.com.pay.tooMuch', { left: fmtEgp(r.max), unit: r.unit });
      shares.push({ id: r.id, amount });
    }
    return shares.length ? { id: this.person().id, shares } : this.i.t('fin.com.pay.tick');
  }
}

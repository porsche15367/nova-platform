import { ChangeDetectionStrategy, Component, computed, inject, input, model, effect, output, untracked } from '@angular/core';
import { fmtEgp, parseEgp, type PaymentDetail, type PaymentInput } from '@nova/shared';
import { api, query } from '../../core/api';
import { Notice } from '../../ui/ui';
import { Books } from './books';

/** Amounts as typed, by invoice; `ahead` is what no invoice covers yet. */
export interface Covers {
  invoices: Record<string, string>;
  ahead: string;
}
export const coversTotal = (c: Covers) => [...Object.values(c.invoices), c.ahead].reduce((n, t) => n + (parseEgp(t) ?? 0), 0);

/** Which of a supplier's invoices a payment covers, and how much of each. */
@Component({
  selector: 'nv-pay-invoices',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Notice],
  host: { class: 'block' },
  template: `
    <fieldset class="m-0 flex flex-col gap-2 border-0 p-0">
      <legend class="mb-1 p-0 text-[13px] font-medium">{{ i.t('fin.sup.paying') }}</legend>
      @if (unpaid.error() && !unpaid.data()) {
        <nv-notice tone="error">{{ b.error(unpaid.error()) }}</nv-notice>
      } @else if (!unpaid.data()) {
        <p class="m-0 text-ink-muted">{{ i.t('common.loading') }}</p>
      }
      @for (r of rows(); track r.id) {
        <div class="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-line px-4 py-2">
          <label class="flex min-h-11 flex-[1_1_240px] cursor-pointer items-center gap-3">
            <input type="checkbox" class="h-5 w-5 accent-action" [checked]="covers().invoices[r.id] !== undefined" (change)="tick(r.id, r.max)" />
            <span class="min-w-0"><span class="block font-medium"><bdi>{{ i.t('fin.sup.title', { n: r.number }) }}</bdi></span>
              <span class="block text-[13px]" [class]="r.overdue ? 'text-urgent' : 'text-ink-muted'">{{ i.t('fin.sup.due', { day: b.day(r.dueDate) }) }}</span></span>
          </label>
          <span class="flex items-center gap-2">
            <input class="input w-36 text-end" dir="ltr" inputmode="decimal" [attr.aria-label]="i.t('fin.amount') + ' ' + r.number" [value]="covers().invoices[r.id] ?? ''" (input)="type(r.id, val($event))" (blur)="tidy(r.id)" />
            <span class="tabular text-[13px] text-ink-muted">{{ i.t('fin.sup.ofTotal', { total: egp(r.max) }) }}</span>
          </span>
        </div>
      } @empty {
        @if (unpaid.data()) {
          <p class="m-0 text-ink-muted">{{ i.t('fin.sup.noUnpaid') }}</p>
        }
      }
      <label class="field mt-2 max-w-sm">{{ i.t('fin.sup.payAhead') }}
        <input class="input w-44" dir="ltr" inputmode="decimal" [value]="covers().ahead" (input)="covers.set({ invoices: covers().invoices, ahead: val($event) })" />
        <span class="text-[13px] font-normal text-ink-muted">{{ i.t('fin.sup.payAheadHint') }}</span>
      </label>
    </fieldset>
  `,
})
export class PayInvoices {
  protected readonly b = inject(Books);
  protected readonly i = this.b.i;
  protected readonly egp = fmtEgp;
  readonly supplierId = input.required<string>();
  /** The payment being changed: what it already covers is free for it again. */
  readonly payment = input<PaymentDetail | null>(null);
  /** An invoice to start with, in full. */
  readonly first = input<string | null>(null);
  readonly covers = model.required<Covers>();
  /** What is being paid without its VAT, in proportion when an invoice is paid in part. */
  readonly beforeVat = output<number>();
  protected val = (e: Event) => (e.target as HTMLInputElement).value;

  protected readonly unpaid = query(() => ['fin-invoices', 'unpaid', this.supplierId()], () => api.finance.invoices({ supplierId: this.supplierId(), filter: 'UNPAID', limit: 100 }));
  protected readonly rows = computed(() => {
    const p = this.payment();
    const live = p?.status === 'PENDING' || p?.status === 'APPROVED';
    const own = new Map((live ? p!.invoices : []).map((x) => [x.id, x.amount]));
    return (this.unpaid.data()?.items ?? [])
      .map((v) => ({ id: v.id, number: v.supplierNumber, dueDate: v.dueDate, overdue: v.overdue, max: v.left + (own.get(v.id) ?? 0), net: v.amount ? (v.amount - v.vat) / v.amount : 1 }))
      .filter((r) => r.max > 0);
  });

  private started = false;
  constructor() {
    effect(() => {
      const c = this.covers();
      this.beforeVat.emit(this.rows().reduce((n, r) => n + Math.round((parseEgp(c.invoices[r.id] ?? '') ?? 0) * r.net), parseEgp(c.ahead) ?? 0));
    });
    effect(() => {
      const row = this.rows().find((r) => r.id === this.first());
      if (this.started || !row) return;
      this.started = true;
      untracked(() => this.type(row.id, fmtEgp(row.max)));
    });
  }

  protected tick(id: string, max: number) {
    if (this.covers().invoices[id] === undefined) return this.type(id, fmtEgp(max));
    this.type(id, '');
  }
  protected type(id: string, text: string) {
    const { [id]: _, ...rest } = this.covers().invoices;
    this.covers.set({ ahead: this.covers().ahead, invoices: text.trim() ? { ...rest, [id]: text } : rest });
  }
  protected tidy(id: string) {
    const n = parseEgp(this.covers().invoices[id] ?? '');
    if (n) this.type(id, fmtEgp(n));
  }

  /** What the server takes, or what is wrong. */
  read(): NonNullable<PaymentInput['supplier']> | string {
    const c = this.covers();
    const invoices = [];
    for (const r of this.rows()) {
      const text = c.invoices[r.id];
      if (text === undefined) continue;
      const amount = parseEgp(text);
      if (!amount) return this.i.t('fin.sup.need.amount');
      if (amount > r.max) return this.i.t('fin.sup.payTooMuch', { n: r.number, left: fmtEgp(r.max) });
      invoices.push({ id: r.id, amount });
    }
    const ahead = c.ahead.trim() ? parseEgp(c.ahead) : 0;
    if (ahead === null) return this.i.t('fin.sup.need.amount');
    if (!invoices.length && !ahead) return this.i.t('fin.sup.payNone');
    return { id: this.supplierId(), invoices, ahead };
  }
}

import { ChangeDetectionStrategy, Component, inject, input, model } from '@angular/core';
import { fmtEgp, fmtPercent, parseEgp, parsePercent, TERM_PARTS_MAX } from '@nova/shared';
import { Icon } from '../../ui/icons';
import { Books } from './books';

/** One part as typed. `value` is an amount on a deal, and a share of the commission in an agreement. */
export interface PartRow {
  key: number;
  client: string;
  value: string;
  days: string;
}
let nextKey = 0;
export const partRow = (r: Partial<PartRow> = {}): PartRow => ({ client: '', value: '', days: '30', ...r, key: nextKey++ });
export const amountRow = (p: { clientPercent: number; amount: number; days: number }) => partRow({ client: fmtPercent(p.clientPercent), value: fmtEgp(p.amount), days: String(p.days) });
export const shareRow = (p: { clientPercent: number; share: number; days: number }) => partRow({ client: fmtPercent(p.clientPercent), value: fmtPercent(p.share), days: String(p.days) });

const digits = (t: string) => t.trim().replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
/** A percentage where 0 means "at contract". */
const clientPercent = (t: string) => (/^0+%?$/.test(digits(t)) ? 0 : parsePercent(t));

/** The rows as the server takes them, or what is wrong with them. */
export function readParts(b: Books, rows: PartRow[], as: 'amount' | 'share'): Array<{ clientPercent: number; value: number; days: number }> | string {
  const need = (k: string, v?: Record<string, string | number>) => b.i.t(`fin.com.need.${k}`, v);
  const out: Array<{ clientPercent: number; value: number; days: number }> = [];
  for (const r of rows) {
    const client = clientPercent(r.client);
    if (client === null) return need('client');
    if (out.length && client < out[out.length - 1].clientPercent) return need('order');
    const value = as === 'amount' ? parseEgp(r.value) : parsePercent(r.value);
    if (!value) return need(as);
    const days = digits(r.days);
    if (!/^\d{1,3}$/.test(days) || Number(days) > 730) return need('days');
    out.push({ clientPercent: client, value, days: Number(days) });
  }
  const sum = out.reduce((n, p) => n + p.value, 0);
  return as === 'share' && sum !== 10_000 ? need('hundred', { n: fmtPercent(sum) }) : out;
}

/** When a commission is paid: each part waits for the client to pay a share of the price. */
@Component({
  selector: 'nv-commission-rows',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon],
  host: { class: 'block' },
  template: `
    <fieldset class="m-0 flex flex-col gap-3 border-0 p-0">
      <legend class="p-0 text-[13px] font-medium">{{ i.t('fin.com.split') }}</legend>
      <p class="m-0 text-[13px] text-ink-muted">{{ i.t('fin.com.splitHint') }}</p>
      @for (r of rows(); track r.key; let n = $index) {
        <div class="flex flex-wrap items-end gap-3 max-sm:rounded-lg max-sm:border max-sm:border-line max-sm:p-3" role="group" [attr.aria-label]="i.t('fin.com.partOf', { n: n + 1 })">
          <label class="field w-52 max-sm:w-full">{{ i.t('fin.com.client') }}<input class="input" dir="ltr" inputmode="decimal" [value]="r.client" (input)="set(r.key, { client: val($event) })" /></label>
          <label class="field w-52 max-sm:w-full">{{ i.t(kind() === 'amount' ? 'fin.com.amount' : 'fin.com.share') }}<input class="input" dir="ltr" inputmode="decimal" [value]="r.value" (input)="set(r.key, { value: val($event) })" /></label>
          <label class="field w-28">{{ i.t('fin.com.days') }}<input class="input" dir="ltr" inputmode="numeric" maxlength="3" [value]="r.days" (input)="set(r.key, { days: val($event) })" /></label>
          @if (rows().length > 1) {
            <button type="button" class="grid h-11 w-11 place-items-center rounded-lg text-ink-muted hover:bg-sunken max-sm:ms-auto" [attr.aria-label]="i.t('fin.com.removePart', { n: n + 1 })" (click)="remove(r.key)"><nv-icon name="x" [size]="18" /></button>
          }
        </div>
      }
      @if (rows().length < max) {
        <button type="button" class="btn btn-sm btn-ghost self-start" (click)="rows.set(rows().concat(blank()))">{{ i.t('fin.com.addPart') }}</button>
      }
    </fieldset>
  `,
})
export class CommissionRows {
  protected readonly i = inject(Books).i;
  readonly kind = input.required<'amount' | 'share'>();
  readonly rows = model.required<PartRow[]>();
  protected readonly max = TERM_PARTS_MAX;
  protected val = (e: Event) => (e.target as HTMLInputElement).value;
  protected blank = () => partRow();
  protected set(key: number, change: Partial<PartRow>) {
    this.rows.set(this.rows().map((r) => (r.key === key ? { ...r, ...change } : r)));
  }
  protected remove(key: number) {
    this.rows.set(this.rows().filter((r) => r.key !== key));
  }
}

import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { fmtEgp, type InvoiceItem } from '@nova/shared';
import { Books } from './books';

export function invoiceState(v: InvoiceItem): { key: string; tone: string } {
  if (v.status === 'VOID') return { key: 'void', tone: '' };
  if (v.paid >= v.amount) return { key: 'paid', tone: 'bg-positive-soft! text-positive!' };
  if (!v.left) return { key: 'waiting', tone: 'bg-action-soft! text-action!' };
  if (v.overdue) return { key: 'late', tone: 'bg-urgent-soft! text-urgent!' };
  return { key: v.paid ? 'part' : 'unpaid', tone: 'bg-clock-soft! text-clock-ink!' };
}

/** Rows of supplier invoices. */
@Component({
  selector: 'nv-invoice-list',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink],
  host: { class: 'block' },
  template: `
    <ul class="m-0 list-none p-0">
      @for (v of items(); track v.id) {
        @let s = state(v);
        <li class="border-b border-line last:border-b-0 hover:bg-sunken/50">
          <a class="flex flex-wrap items-start gap-x-6 gap-y-1 px-5 py-3 text-ink no-underline" [routerLink]="['/accounting/suppliers/invoices', v.id]">
            <span class="min-w-0 flex-[1_1_240px]">
              @if (showSupplier()) {
                <span class="block font-semibold"><bdi>{{ v.supplier.name }}</bdi></span>
              }
              <span class="block" [class]="showSupplier() ? 'text-[13px] text-ink-muted' : 'font-semibold'"><bdi dir="ltr">{{ v.supplierNumber }}</bdi> · {{ b.day(v.date) }}</span>
              <span class="block text-[13px] text-ink-muted"><bdi>{{ v.memo }}</bdi></span>
            </span>
            <span class="flex flex-col items-end gap-1 max-sm:items-start">
              <span class="tabular font-semibold"><bdi dir="ltr">{{ egp(v.amount) }}</bdi></span>
              @if (v.status === 'OPEN' && v.paid < v.amount) {
                @if (v.paid) {
                  <span class="text-[13px]">{{ i.t('fin.sup.left') }}: <bdi dir="ltr">{{ egp(v.amount - v.paid) }}</bdi></span>
                }
                <span class="text-[13px]" [class]="v.overdue ? 'font-medium text-urgent' : 'text-ink-muted'">{{ i.t('fin.sup.due', { day: b.day(v.dueDate) }) }}</span>
              }
              <span class="chip" [class]="s.tone">{{ i.t('fin.sup.state.' + s.key) }}</span>
            </span>
          </a>
        </li>
      }
    </ul>
  `,
})
export class InvoiceList {
  protected readonly b = inject(Books);
  protected readonly i = this.b.i;
  protected readonly egp = fmtEgp;
  protected readonly state = invoiceState;
  readonly items = input.required<InvoiceItem[]>();
  readonly showSupplier = input(true);
}

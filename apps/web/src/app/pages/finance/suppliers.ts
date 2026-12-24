import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { fmtEgp, INVOICE_FILTERS, type InvoiceAges, type InvoiceFilter } from '@nova/shared';
import { api, debounced, pagedQuery, query } from '../../core/api';
import { LoadMore } from '../../ui/paging';
import { Select, type SelectOption } from '../../ui/select';
import { Empty, Notice, Stat } from '../../ui/ui';
import { Books } from './books';
import { InvoiceList } from './invoice-list';

export const AGES = ['notDue', 'days30', 'days60', 'days90', 'older'] as const satisfies ReadonlyArray<keyof InvoiceAges>;

/** What the company owes its suppliers. It opens on unpaid invoices, the soonest due first. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, RouterLink, Empty, InvoiceList, LoadMore, Notice, Select, Stat],
  host: { class: 'contents' },
  template: `
    @if (sum.data(); as s) {
      <section class="grid grid-cols-5 gap-4 max-lg:grid-cols-3 max-sm:grid-cols-2">
        @for (a of ages; track a) {
          <nv-stat [label]="i.t('fin.sup.' + a)" [value]="egp(s.ages[a])" [tone]="a !== 'notDue' && s.ages[a] ? 'urgent' : undefined" />
        }
      </section>
      @if (s.books !== s.suppliers) {
        <nv-notice tone="warn">{{ i.t('fin.sup.gap', { books: egp(s.books), suppliers: egp(s.suppliers) }) }}</nv-notice>
      }
    }
    <section class="panel min-w-0 overflow-hidden">
      <div class="flex flex-wrap items-center gap-3 border-b border-line px-5 py-3">
        <div class="flex gap-2" role="group" [attr.aria-label]="i.t('fin.sup.which')">
          @for (v of views; track v) {
            <button type="button" class="btn btn-sm" [class]="view() === v ? 'btn-primary' : 'btn-secondary'" [attr.aria-pressed]="view() === v" (click)="view.set(v)">{{ i.t('fin.sup.' + v) }}</button>
          }
        </div>
        @let hint = i.t(view() === 'invoices' ? 'fin.sup.search' : 'fin.sup.searchSupplier');
        <input class="input w-72 max-sm:w-full" type="search" [placeholder]="hint" [attr.aria-label]="hint" [(ngModel)]="q" />
        @if (view() === 'invoices') {
          <nv-select class="w-44" [ariaLabel]="i.t('common.status')" [options]="filters" [(ngModel)]="filter" />
        }
        @if (b.canWrite()) {
          <a class="btn btn-primary ms-auto" routerLink="/accounting/suppliers/invoices/new">{{ i.t('fin.sup.add') }}</a>
        }
      </div>
      @let list = view() === 'invoices' ? invoices : suppliers;
      @if (list.error() && !list.data()) {
        <nv-notice tone="error" class="m-4">{{ b.error(list.error()) }}</nv-notice>
      } @else if (!list.data()) {
        <nv-empty>{{ i.t('common.loading') }}</nv-empty>
      } @else if (!list.data()!.length) {
        <nv-empty>{{ i.t('fin.sup.' + emptyKey()) }}</nv-empty>
      } @else {
        @if (view() === 'invoices') {
          <nv-invoice-list [items]="invoices.data()!" />
        } @else {
          <ul class="m-0 list-none p-0">
            @for (s of suppliers.data(); track s.id) {
              <li class="border-b border-line last:border-b-0 hover:bg-sunken/50">
                <a class="flex flex-wrap items-start gap-x-6 gap-y-1 px-5 py-3 text-ink no-underline" [routerLink]="['/accounting/suppliers', s.id]">
                  <span class="min-w-0 flex-[1_1_240px]">
                    <span class="block font-semibold"><bdi>{{ s.name }}</bdi></span>
                    @if (s.taxNumber || s.phone) {
                      <span class="block text-[13px] text-ink-muted"><bdi dir="ltr">{{ s.taxNumber }}</bdi>{{ s.taxNumber && s.phone ? ' · ' : '' }}<bdi dir="ltr">{{ s.phone }}</bdi></span>
                    }
                  </span>
                  <span class="flex flex-col items-end gap-1 max-sm:items-start">
                    <span class="tabular font-semibold"><bdi dir="ltr">{{ egp(size(s.owed)) }}</bdi></span>
                    <span class="text-[13px] text-ink-muted">{{ i.t(s.owed < 0 ? 'fin.sup.aheadNow' : 'fin.sup.owedNow') }}</span>
                    @if (s.overdue) {
                      <span class="text-[13px] font-medium text-urgent">{{ i.t('fin.sup.late', { amount: egp(s.overdue) }) }}</span>
                    }
                    @if (!s.active) {
                      <span class="chip">{{ i.t('fin.sup.closed') }}</span>
                    }
                  </span>
                </a>
              </li>
            }
          </ul>
        }
        <nv-load-more class="border-t border-line empty:hidden" [shown]="list.data()!.length" [hasMore]="list.hasMore()" [loading]="list.loadingMore()" (more)="list.loadMore()" />
      }
    </section>
  `,
})
export class SuppliersPage {
  protected readonly b = inject(Books);
  protected readonly i = this.b.i;
  protected readonly egp = fmtEgp;
  protected readonly size = Math.abs;
  protected readonly ages = AGES;
  protected readonly views = ['invoices', 'suppliers'] as const;
  protected readonly view = signal<'invoices' | 'suppliers'>('invoices');
  protected readonly q = signal('');
  protected readonly filter = signal<InvoiceFilter | ''>(INVOICE_FILTERS.find((f) => f === inject(ActivatedRoute).snapshot.queryParamMap.get('filter')) ?? 'UNPAID');
  private readonly qd = debounced(this.q);
  protected readonly sum = query(() => ['fin-supplier-summary'], () => api.finance.supplierSummary());
  protected readonly invoices = pagedQuery(
    () => ['fin-invoices', this.filter(), this.qd()],
    (_k, cursor) => api.finance.invoices({ filter: this.filter() || undefined, q: this.qd() || undefined, cursor }),
  );
  protected readonly suppliers = pagedQuery(
    () => ['fin-suppliers', this.qd()],
    (_k, cursor) => api.finance.suppliers({ q: this.qd() || undefined, cursor }),
  );
  protected readonly filters: SelectOption[] = [{ value: '', label: this.i.t('fin.sup.filter.ALL') }, ...INVOICE_FILTERS.map((f) => ({ value: f, label: this.i.t('fin.sup.filter.' + f) }))];
  protected readonly emptyKey = computed(() => {
    if (this.view() === 'suppliers') return this.q() ? 'noSupplierMatch' : 'noSuppliers';
    return this.q() || this.filter() !== 'UNPAID' ? 'noMatch' : 'none';
  });
}

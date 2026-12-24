import { ChangeDetectionStrategy, Component, computed, inject, linkedSignal, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { fmtEgp, westernDigits, type SupplierDetail } from '@nova/shared';
import { api, pagedQuery, query, QueryRegistry } from '../../core/api';
import { Confirm } from '../../ui/confirm';
import { Flash } from '../../ui/flash';
import { Icon } from '../../ui/icons';
import { LoadMore } from '../../ui/paging';
import { Empty, Notice, Stat } from '../../ui/ui';
import { Books } from './books';
import { InvoiceList } from './invoice-list';
import { MonthRangePicker, type MonthRange } from './range';

/** One supplier: what is owed, their invoices, and everything that moved their account. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, Empty, Icon, InvoiceList, LoadMore, MonthRangePicker, Notice, Stat],
  host: { class: 'contents' },
  template: `
    <div class="flex flex-wrap items-center gap-3">
      <a routerLink="/accounting/suppliers" class="grid h-11 w-11 place-items-center rounded-lg text-ink hover:bg-sunken" [attr.aria-label]="i.t('common.back')"><nv-icon name="arrow-left" /></a>
      @if (supplier(); as s) {
        <div class="min-w-0 flex-1">
          <h2 class="m-0 text-xl font-semibold"><bdi>{{ s.name }}</bdi></h2>
          @if (s.taxNumber || s.phone) {
            <div class="text-[13px] text-ink-muted"><bdi dir="ltr">{{ s.taxNumber }}</bdi>{{ s.taxNumber && s.phone ? ' · ' : '' }}<bdi dir="ltr">{{ s.phone }}</bdi></div>
          }
        </div>
        @if (!s.active) {
          <span class="chip">{{ i.t('fin.sup.closed') }}</span>
        }
        @if (b.canWrite() && !editing()) {
          <div class="flex flex-wrap gap-2">
            @if (s.active) {
              <a class="btn btn-primary" routerLink="/accounting/payments/new" [queryParams]="{ supplier: s.id }">{{ i.t('fin.sup.pay') }}</a>
              <a class="btn btn-secondary" routerLink="/accounting/suppliers/invoices/new" [queryParams]="{ supplier: s.id }">{{ i.t('fin.sup.add') }}</a>
            }
            <button type="button" class="btn btn-ghost" (click)="edit(s)">{{ i.t('common.edit') }}</button>
          </div>
        }
      }
    </div>
    @if (error()) {
      <nv-notice tone="error">{{ error() }}</nv-notice>
    }
    @if (q.error() && !supplier()) {
      <nv-notice tone="error">{{ b.error(q.error()) }}</nv-notice>
    } @else if (supplier(); as s) {
      @if (editing()) {
        <form class="panel flex flex-col gap-4 p-5" (submit)="$event.preventDefault(); save(s)">
          <div class="flex flex-wrap gap-3">
            <label class="field flex-[2_1_260px]">{{ i.t('fin.sup.name') }}<input class="input" maxlength="160" [value]="name()" (input)="name.set(val($event))" /></label>
            <label class="field flex-[1_1_180px]">{{ i.t('fin.sup.taxNumber') }}<input class="input" dir="ltr" inputmode="numeric" maxlength="20" [value]="tax()" (input)="tax.set(val($event))" /></label>
            <label class="field flex-[1_1_180px]">{{ i.t('fin.sup.phone') }}<input class="input" dir="ltr" type="tel" maxlength="40" [value]="phone()" (input)="phone.set(val($event))" /></label>
          </div>
          <div class="flex flex-wrap gap-2">
            <button type="submit" class="btn btn-primary" [disabled]="busy()">{{ i.t('common.save') }}</button>
            <button type="button" class="btn btn-ghost" (click)="editing.set(false)">{{ i.t('common.cancel') }}</button>
            <button type="button" class="btn btn-move ms-auto" [disabled]="busy()" (click)="toggle(s)">{{ i.t(s.active ? 'fin.sup.close' : 'fin.sup.reopen') }}</button>
          </div>
        </form>
      }
      <section class="grid grid-cols-3 gap-4 max-sm:grid-cols-1">
        <nv-stat [label]="i.t(s.owed < 0 ? 'fin.sup.aheadNow' : 'fin.sup.owedNow')" [value]="egp(size(s.owed))" />
        <nv-stat [label]="i.t('fin.sup.notDue')" [value]="egp(s.ages.notDue)" />
        <nv-stat [label]="i.t('fin.sup.filter.OVERDUE')" [value]="egp(s.overdue)" [tone]="s.overdue ? 'urgent' : undefined" />
      </section>
      @if (s.ahead.length) {
        <section class="panel px-5 py-4">
          <h3 class="m-0 text-base font-semibold">{{ i.t('fin.sup.aheadTitle') }}</h3>
          @for (p of s.ahead; track p.paymentId) {
            <a class="link block pt-2" [routerLink]="['/accounting/payments', p.paymentId]">{{ i.t('fin.sup.aheadLine', { n: p.number, day: b.day(p.paidOn), left: egp(p.left) }) }}</a>
          }
        </section>
      }
      <section class="panel overflow-hidden">
        <h3 class="m-0 border-b border-line px-5 py-3 text-base font-semibold">{{ i.t('fin.sup.invoices') }}</h3>
        @if (invoices.data()?.length) {
          <nv-invoice-list [items]="invoices.data()!" [showSupplier]="false" />
          <nv-load-more class="border-t border-line empty:hidden" [shown]="invoices.data()!.length" [hasMore]="invoices.hasMore()" [loading]="invoices.loadingMore()" (more)="invoices.loadMore()" />
        } @else {
          <nv-empty>{{ i.t(invoices.data() ? 'fin.sup.noMatch' : 'common.loading') }}</nv-empty>
        }
      </section>
      <section class="panel overflow-hidden">
        <div class="flex flex-wrap items-end justify-between gap-3 border-b border-line px-5 py-3">
          <h3 class="m-0 text-base font-semibold">{{ i.t('fin.sup.statement') }}</h3>
          <nv-month-range [(range)]="range" />
        </div>
        @if (st.data(); as t) {
          <div class="overflow-x-auto">
            <table class="table-std">
              <thead><tr><th>{{ i.t('fin.date') }}</th><th>{{ i.t('fin.number') }}</th><th>{{ i.t('fin.memo') }}</th><th class="text-end!">{{ i.t('fin.sup.invoiced') }}</th><th class="text-end!">{{ i.t('fin.sup.paid') }}</th><th class="text-end!">{{ i.t('fin.balance') }}</th></tr></thead>
              <tbody>
                <tr class="text-ink-muted"><td colspan="5">{{ i.t('fin.openingBalance') }}</td><td class="text-end whitespace-nowrap"><bdi dir="ltr">{{ egp(t.opening) }}</bdi></td></tr>
                @for (r of t.rows; track r.id) {
                  <tr>
                    <td class="whitespace-nowrap">{{ b.day(r.date) }}</td>
                    <td><a class="link" [routerLink]="['/accounting/entries', r.entry.id]">{{ r.entry.number }}</a></td>
                    <td class="min-w-48"><bdi>{{ r.memo }}</bdi></td>
                    <td class="text-end whitespace-nowrap"><bdi dir="ltr">{{ r.amount > 0 ? egp(r.amount) : '' }}</bdi></td>
                    <td class="text-end whitespace-nowrap"><bdi dir="ltr">{{ r.amount < 0 ? egp(-r.amount) : '' }}</bdi></td>
                    <td class="text-end font-semibold whitespace-nowrap"><bdi dir="ltr">{{ egp(r.balance) }}</bdi></td>
                  </tr>
                }
                <tr class="font-semibold"><td colspan="5">{{ i.t('fin.closingBalance') }}</td><td class="text-end whitespace-nowrap"><bdi dir="ltr">{{ egp(t.closing) }}</bdi></td></tr>
              </tbody>
            </table>
          </div>
        } @else {
          <nv-empty>{{ st.error() ? b.error(st.error()) : i.t('common.loading') }}</nv-empty>
        }
      </section>
    } @else {
      <nv-empty>{{ i.t('common.loading') }}</nv-empty>
    }
  `,
})
export class SupplierPage {
  protected readonly b = inject(Books);
  protected readonly i = this.b.i;
  private readonly confirm = inject(Confirm);
  private readonly flash = inject(Flash);
  private readonly registry = inject(QueryRegistry);
  protected readonly egp = fmtEgp;
  protected readonly size = Math.abs;
  private readonly id = toSignal(inject(ActivatedRoute).paramMap.pipe(map((p) => p.get('id')!)), { requireSync: true });
  protected readonly q = query(() => ['fin-supplier', this.id()], () => api.finance.supplier(this.id()));
  protected readonly supplier = computed(() => (this.q.data()?.id === this.id() ? this.q.data()! : null));
  protected readonly invoices = pagedQuery(() => ['fin-invoices', 'supplier', this.id()], (_k, cursor) => api.finance.invoices({ supplierId: this.id(), limit: 10, cursor }));
  protected readonly range = linkedSignal<MonthRange>(() => ({ from: this.b.books()!.startMonth, to: this.b.months()[0].value }));
  protected readonly st = query(() => ['fin-supplier-statement', this.id(), this.range().from, this.range().to], () => api.finance.supplierStatement(this.id(), this.range()));

  protected readonly editing = signal(false);
  protected readonly name = signal('');
  protected readonly tax = signal('');
  protected readonly phone = signal('');
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected val = (e: Event) => (e.target as HTMLInputElement).value;

  protected edit(s: SupplierDetail) {
    this.name.set(s.name);
    this.tax.set(s.taxNumber ?? '');
    this.phone.set(s.phone ?? '');
    this.error.set('');
    this.editing.set(true);
  }

  private async run(work: () => Promise<unknown>) {
    this.busy.set(true);
    this.error.set('');
    try {
      await work();
      await this.q.reload();
      this.registry.invalidate('fin-suppliers', 'fin-invoices', 'fin-history');
      this.editing.set(false);
      this.flash.show(this.i.t('fin.sup.changed'));
    } catch (e) {
      this.error.set(this.b.error(e));
    } finally {
      this.busy.set(false);
    }
  }

  protected save(s: SupplierDetail) {
    const tax = westernDigits(this.tax()).replace(/[\s-]/g, '');
    if (this.name().trim().length < 2) return this.error.set(this.i.t('fin.sup.need.supplier'));
    if (tax && !/^\d{9}$/.test(tax)) return this.error.set(this.i.t('fin.sup.need.tax'));
    void this.run(() => api.finance.updateSupplier(s.id, { name: this.name().trim(), taxNumber: tax || null, phone: this.phone().trim() || null }));
  }

  protected async toggle(s: SupplierDetail) {
    if (s.active && !(await this.confirm.ask({ title: `${this.i.t('fin.sup.close')}: ${s.name}`, body: this.i.t('fin.sup.closeBody'), confirm: this.i.t('fin.sup.close') }))) return;
    await this.run(() => api.finance.updateSupplier(s.id, { active: !s.active }));
  }
}

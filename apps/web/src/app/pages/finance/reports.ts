import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, linkedSignal, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { addMonths, balanceSheet, fmtEgp, profitLoss, type ReportPart } from '@nova/shared';
import { api, query } from '../../core/api';
import { Select } from '../../ui/select';
import { Empty, Notice } from '../../ui/ui';
import { Books } from './books';
import { MonthRangePicker, type MonthRange } from './range';

const span = (r: MonthRange) => {
  const [a, b] = [r.from, r.to].map((m) => Number(m.slice(0, 4)) * 12 + Number(m.slice(5)));
  return b - a + 1;
};

/** The profit and loss, and the balance sheet. Both are read from the trial balance, so they can never disagree with it. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgTemplateOutlet, RouterLink, Empty, MonthRangePicker, Notice, Select],
  host: { class: 'contents' },
  template: `
    <ng-template #part let-title="title" let-p="p" let-total="total">
      <tr class="bg-sunken"><th colspan="3" scope="rowgroup" class="text-start!">{{ title }}</th></tr>
      @for (r of $any(p).rows; track r.accountId) {
        <tr [class.font-medium]="!r.isLeaf">
          <td [style.padding-inline-start.px]="12 + r.depth * 16">
            @if (r.isLeaf) {
              <a class="text-ink no-underline hover:underline" [routerLink]="['/accounting/tree', r.accountId]">{{ b.name(r) }}</a>
            } @else {
              {{ b.name(r) }}
            }
          </td>
          <ng-container [ngTemplateOutlet]="cells" [ngTemplateOutletContext]="{ s: r }" />
        </tr>
      }
      @if (total) {
        <tr class="font-semibold"><td>{{ total }}</td><ng-container [ngTemplateOutlet]="cells" [ngTemplateOutletContext]="{ s: p }" /></tr>
      }
    </ng-template>
    <ng-template #cells let-s="s">
      <td class="text-end whitespace-nowrap"><bdi dir="ltr">{{ egp(s.amount) }}</bdi></td>
      @if (showBefore()) {
        <td class="text-end whitespace-nowrap text-ink-muted"><bdi dir="ltr">{{ egp(s.before) }}</bdi></td>
      }
    </ng-template>
    <section class="panel min-w-0 overflow-hidden">
      <div class="flex flex-wrap items-end gap-3 border-b border-line px-5 py-3">
        <div class="flex gap-2" role="group" [attr.aria-label]="i.t('fin.rep.which')">
          @for (v of views; track v) {
            <button type="button" class="btn btn-sm" [class]="view() === v ? 'btn-primary' : 'btn-secondary'" [attr.aria-pressed]="view() === v" (click)="view.set(v)">{{ i.t('fin.rep.' + v) }}</button>
          }
        </div>
        @if (view() === 'pl') {
          <nv-month-range [(range)]="range" />
        } @else {
          <label class="field w-44">{{ i.t('fin.rep.asOf') }}<nv-select [options]="b.months()" [value]="month()" (valueChange)="month.set($event)" /></label>
        }
      </div>
      @if (q.error() && !q.data()) {
        <nv-notice tone="error" class="m-4">{{ b.error(q.error()) }}</nv-notice>
      } @else if (!q.data() || (earlier() && !old.data() && !old.error())) {
        <nv-empty>{{ i.t('common.loading') }}</nv-empty>
      } @else if (view() === 'pl') {
        @let r = pl()!;
        <p class="m-0 px-5 pt-4 text-[13px] text-ink-muted">{{ earlier() ? i.t('fin.rep.compared', { from: b.month(earlier()!.from), to: b.month(earlier()!.to) }) : i.t('fin.rep.noBefore') }}</p>
        @if (r.revenue.rows.length || r.sales.rows.length || r.costs.rows.length) {
          <div class="overflow-x-auto pt-3">
            <table class="table-std">
              <thead><tr><th>{{ i.t('fin.account') }}</th><th class="text-end!">{{ i.t('fin.rep.now') }}</th>@if (showBefore()) {<th class="text-end!">{{ i.t('fin.rep.before') }}</th>}</tr></thead>
              <tbody>
                <ng-container [ngTemplateOutlet]="part" [ngTemplateOutletContext]="{ title: i.t('fin.rep.revenue'), p: r.revenue, total: i.t('fin.total') }" />
                @if (r.sales.rows.length) {
                  <ng-container [ngTemplateOutlet]="part" [ngTemplateOutletContext]="{ title: i.t('fin.rep.sales'), p: inside(r.sales) }" />
                  <tr class="font-semibold"><td>{{ i.t('fin.rep.gross') }}</td><ng-container [ngTemplateOutlet]="cells" [ngTemplateOutletContext]="{ s: r.gross }" /></tr>
                }
                <ng-container [ngTemplateOutlet]="part" [ngTemplateOutletContext]="{ title: i.t('fin.rep.costs'), p: r.costs, total: i.t('fin.rep.totalCosts') }" />
                <tr class="border-t-2 border-line text-lg font-semibold" [class.text-urgent]="r.profit.amount < 0"><td>{{ i.t(r.profit.amount < 0 ? 'fin.rep.loss' : 'fin.rep.profit') }}</td><ng-container [ngTemplateOutlet]="cells" [ngTemplateOutletContext]="{ s: r.profit }" /></tr>
              </tbody>
            </table>
          </div>
        } @else {
          <nv-empty>{{ i.t('fin.rep.none') }}</nv-empty>
        }
      } @else {
        @let r = bs()!;
        @let ok = r.assets.amount === r.claims.amount;
        <nv-notice class="mx-5 mt-4" [tone]="ok ? 'success' : 'error'">{{ i.t(ok ? 'fin.rep.match' : 'fin.rep.noMatch') }}</nv-notice>
        <div class="overflow-x-auto pt-4">
          <table class="table-std">
            <thead><tr><th>{{ i.t('fin.account') }}</th><th class="text-end!">{{ i.t('fin.rep.end') }}</th><th class="text-end!">{{ i.t('fin.rep.start') }}</th></tr></thead>
            <tbody>
              <ng-container [ngTemplateOutlet]="part" [ngTemplateOutletContext]="{ title: i.t('fin.rep.assets'), p: r.assets, total: i.t('fin.rep.totalAssets') }" />
              <ng-container [ngTemplateOutlet]="part" [ngTemplateOutletContext]="{ title: i.t('fin.rep.liabilities'), p: r.liabilities, total: i.t('fin.total') }" />
              <ng-container [ngTemplateOutlet]="part" [ngTemplateOutletContext]="{ title: i.t('fin.rep.equity'), p: r.equity }" />
              <tr class="font-medium"><td>{{ i.t(r.profit.amount < 0 ? 'fin.rep.lostSoFar' : 'fin.rep.kept') }}<span class="block text-[13px] font-normal text-ink-muted">{{ i.t('fin.rep.keptHint') }}</span></td><ng-container [ngTemplateOutlet]="cells" [ngTemplateOutletContext]="{ s: r.profit }" /></tr>
              <tr class="border-t-2 border-line font-semibold"><td>{{ i.t('fin.rep.claims') }}</td><ng-container [ngTemplateOutlet]="cells" [ngTemplateOutletContext]="{ s: r.claims }" /></tr>
            </tbody>
          </table>
        </div>
      }
    </section>
  `,
})
export class ReportsPage {
  protected readonly b = inject(Books);
  protected readonly i = this.b.i;
  protected readonly egp = fmtEgp;
  protected readonly views = ['pl', 'bs'] as const;
  protected readonly view = signal<'pl' | 'bs'>('pl');
  private readonly asked = toSignal(inject(ActivatedRoute).queryParamMap, { requireSync: true });
  protected readonly range = linkedSignal<MonthRange>(() => {
    const m = this.asked().get('month');
    return m ? { from: m, to: m } : { from: this.b.books()!.startMonth, to: this.b.months()[0].value };
  });
  protected readonly month = linkedSignal(() => this.range().to);
  /** The same number of months just before, while the books cover all of them. */
  protected readonly earlier = computed<MonthRange | null>(() => {
    if (this.view() === 'bs') return null;
    const r = this.range();
    const from = addMonths(r.from, -span(r));
    return from < this.b.books()!.startMonth ? null : { from, to: addMonths(r.from, -1) };
  });
  protected readonly showBefore = computed(() => this.view() === 'bs' || (!!this.earlier() && !!this.old.data()));
  private readonly period = computed<MonthRange>(() => (this.view() === 'pl' ? this.range() : { from: this.month(), to: this.month() }));
  protected readonly q = query(() => ['fin-balance', this.period().from, this.period().to], (k) => api.finance.trialBalance({ from: String(k[1]), to: String(k[2]) }));
  protected readonly old = query(() => (this.earlier() ? ['fin-balance', this.earlier()!.from, this.earlier()!.to] : null), (k) => api.finance.trialBalance({ from: String(k[1]), to: String(k[2]) }));
  protected readonly pl = computed(() => (this.q.data() ? profitLoss(this.q.data()!, this.earlier() ? this.old.data() : null) : null));
  protected readonly bs = computed(() => (this.q.data() ? balanceSheet(this.q.data()!) : null));
  /** Without the group itself, which the heading already names. */
  protected readonly inside = (p: ReportPart): ReportPart => ({ ...p, rows: p.rows.filter((r) => r.depth > 0).map((r) => ({ ...r, depth: r.depth - 1 })) });
}

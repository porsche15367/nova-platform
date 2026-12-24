import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { fmtPercent, parsePercent, TAX_KINDS, type TaxKind } from '@nova/shared';
import { RouterLink } from '@angular/router';
import { api, query, QueryRegistry } from '../../core/api';
import { Flash } from '../../ui/flash';
import { Empty, Notice } from '../../ui/ui';
import { Books, today } from './books';
import { COMMISSION_KEYS } from './commissions';

/** The tax rates. The accountant enters each one with the day it starts, and until then there is no tax. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, Empty, Notice],
  host: { class: 'contents' },
  template: `
    @if (q.error() && !q.data()) {
      <nv-notice tone="error">{{ b.error(q.error()) }}</nv-notice>
    } @else if (q.data(); as d) {
      <a class="btn btn-secondary self-start" routerLink="/accounting/taxes/month">{{ i.t('fin.tax.month.title') }}</a>
      <section class="panel overflow-hidden">
        <h2 class="m-0 px-5 pt-3 text-base font-semibold">{{ i.t('fin.tax.title') }}</h2>
        <p class="m-0 px-5 pb-3 text-[13px] text-ink-muted">{{ i.t('fin.tax.hint') }}</p>
        <ul class="m-0 list-none p-0">
          @for (k of kinds; track k) {
            @let now = d.now[k];
            <li class="flex flex-col gap-3 border-t border-line px-5 py-3">
              <div class="flex flex-wrap items-center gap-x-6 gap-y-2">
                <span class="min-w-0 flex-[1_1_280px]"><span class="block font-medium">{{ i.t('fin.tax.kind.' + k) }}</span><span class="block text-[13px] text-ink-muted">{{ i.t('fin.tax.about.' + k) }}</span></span>
                @if (now) {
                  <span class="text-end max-sm:text-start"><b class="tabular"><bdi dir="ltr">{{ pct(now.percent) }}%</bdi></b><span class="block text-[13px] text-ink-muted">{{ i.t('fin.tax.since', { day: b.day(now.startsOn) }) }}</span></span>
                } @else {
                  <span class="text-ink-muted">{{ i.t('fin.tax.notSet') }}</span>
                }
                @if (b.canWrite()) {
                  <button type="button" class="btn btn-sm btn-secondary" [attr.aria-expanded]="open() === k" (click)="start(k, now?.percent)">{{ i.t(now ? 'fin.tax.change' : 'fin.tax.set') }}</button>
                }
              </div>
              @if (open() === k) {
                <form class="flex flex-col gap-3 rounded-lg bg-sunken p-4" (submit)="$event.preventDefault(); save(k)">
                  <div class="flex flex-wrap gap-3">
                    <label class="field w-36">{{ i.t('fin.tax.percent') }}<input class="input" dir="ltr" inputmode="decimal" [value]="percent()" (input)="percent.set(val($event))" /></label>
                    <label class="field w-48">{{ i.t('fin.tax.from') }}<input class="input" type="date" [value]="day()" (input)="day.set(val($event))" /></label>
                    <label class="field flex-[1_1_220px]">{{ i.t('fin.tax.reason') }}<input class="input" maxlength="300" [value]="reason()" (input)="reason.set(val($event))" /></label>
                  </div>
                  <p class="m-0 text-[13px] text-ink-muted">{{ i.t('fin.tax.stay') }}</p>
                  @if (error()) {
                    <nv-notice tone="error">{{ error() }}</nv-notice>
                  }
                  <div class="flex gap-2">
                    <button type="submit" class="btn btn-primary" [disabled]="busy()">{{ i.t('common.save') }}</button>
                    <button type="button" class="btn btn-ghost" (click)="open.set(null)">{{ i.t('common.cancel') }}</button>
                  </div>
                </form>
              }
            </li>
          }
        </ul>
      </section>
      <section class="panel overflow-hidden">
        <h2 class="m-0 border-b border-line px-5 py-3 text-base font-semibold">{{ i.t('fin.tax.history') }}</h2>
        <ul class="m-0 list-none p-0">
          @for (r of d.history; track r.id) {
            <li class="border-b border-line px-5 py-3 last:border-b-0">
              <span class="block font-medium">{{ i.t('fin.tax.kind.' + r.kind) }}: {{ i.t('fin.tax.line', { p: pct(r.percent), day: b.day(r.startsOn) }) }}</span>
              <span class="block"><bdi>{{ r.reason }}</bdi></span>
              <span class="block text-[13px] text-ink-muted">{{ i.t('fin.tax.by', { name: r.setByName, at: i.dt(r.setAt) }) }}</span>
            </li>
          } @empty {
            <li><nv-empty>{{ i.t('fin.tax.none') }}</nv-empty></li>
          }
        </ul>
      </section>
    } @else {
      <nv-empty>{{ i.t('common.loading') }}</nv-empty>
    }
  `,
})
export class TaxesPage {
  protected readonly b = inject(Books);
  protected readonly i = this.b.i;
  private readonly flash = inject(Flash);
  private readonly registry = inject(QueryRegistry);
  protected readonly pct = fmtPercent;
  protected readonly kinds = TAX_KINDS;
  protected readonly q = query(() => ['fin-taxes'], () => api.finance.taxes());
  protected readonly open = signal<TaxKind | null>(null);
  protected readonly percent = signal('');
  protected readonly day = signal('');
  protected readonly reason = signal('');
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected val = (e: Event) => (e.target as HTMLInputElement).value;

  protected start(k: TaxKind, now?: number) {
    this.percent.set(now === undefined ? '' : fmtPercent(now));
    this.day.set(today());
    this.reason.set('');
    this.error.set('');
    this.open.set(k);
  }

  protected async save(kind: TaxKind) {
    const need = (k: string) => this.error.set(this.i.t(`fin.tax.need.${k}`));
    const percent = /^[0٠]+[%٪]?$/.test(this.percent().trim()) ? 0 : parsePercent(this.percent());
    if (percent === null) return need('percent');
    if (!this.day()) return need('day');
    const reason = this.reason().trim();
    if (reason.length < 3) return need('reason');
    this.busy.set(true);
    this.error.set('');
    try {
      this.q.set(await api.finance.setTax({ kind, percent, startsOn: this.day(), reason }));
      this.registry.invalidate(...COMMISSION_KEYS);
      this.open.set(null);
      this.flash.show(this.i.t('fin.tax.saved'));
    } catch (e) {
      this.error.set(this.b.error(e));
    } finally {
      this.busy.set(false);
    }
  }
}

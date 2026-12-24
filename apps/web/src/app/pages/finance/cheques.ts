import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { CHEQUE_DIRECTIONS, CHEQUE_STATUSES, fmtEgp, type ChequeDirection, type ChequeStatus } from '@nova/shared';
import { api, debounced, pagedQuery, query } from '../../core/api';
import { LoadMore } from '../../ui/paging';
import { Select, type SelectOption } from '../../ui/select';
import { Empty, Notice } from '../../ui/ui';
import { Books } from './books';

export const CHEQUE_TONE: Record<ChequeStatus, string> = {
  NEW: '',
  WAITING: 'bg-clock-soft! text-clock-ink!',
  CLEARED: 'bg-positive-soft! text-positive!',
  BOUNCED: 'bg-urgent-soft! text-urgent!',
  PASSED: 'bg-action-soft! text-action!',
  CANCELLED: '',
};

/** Cheques received and given. It opens on the ones still waiting, soonest first. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, RouterLink, Empty, LoadMore, Notice, Select],
  host: { class: 'contents' },
  template: `
    @if (sum.data(); as s) {
      <div class="grid grid-cols-2 gap-4 max-sm:grid-cols-1">
        @for (d of directions; track d) {
          <button type="button" class="panel flex cursor-pointer flex-col items-start justify-start p-5 text-start hover:bg-sunken/50" [class.outline-2]="direction() === d" [class.outline-action]="direction() === d" [attr.aria-pressed]="direction() === d" (click)="show(d)">
            <span class="block text-ink-muted">{{ i.t('fin.chq.waiting' + d) }}</span>
            <span class="tabular mt-1 block text-2xl font-medium"><bdi dir="ltr">{{ egp(s[d].amount) }}</bdi><span class="ms-1.5 text-sm text-ink-muted">{{ i.t('common.egp') }}</span></span>
            @if (s[d].due) {
              <span class="mt-1 block text-[13px] font-medium text-urgent">{{ i.t('fin.chq.dueNow', { n: s[d].due }) }}</span>
            }
          </button>
        }
      </div>
    }
    <section class="panel min-w-0 overflow-hidden">
      <div class="flex flex-wrap items-center gap-3 border-b border-line px-5 py-3">
        <input class="input w-60 max-sm:w-full" type="search" [placeholder]="i.t('fin.chq.search')" [attr.aria-label]="i.t('fin.chq.search')" [(ngModel)]="q" />
        <nv-select class="w-40" [ariaLabel]="i.t('fin.chq.which')" [options]="sides" [(ngModel)]="direction" />
        <nv-select class="w-44" [ariaLabel]="i.t('common.status')" [options]="statuses" [(ngModel)]="status" />
        @if (b.canWrite()) {
          <a class="btn btn-primary ms-auto" routerLink="/accounting/cheques/new">{{ i.t('fin.chq.add') }}</a>
        }
      </div>
      @if (list.error() && !list.data()) {
        <nv-notice tone="error" class="m-4">{{ b.error(list.error()) }}</nv-notice>
      } @else if (!list.data()) {
        <nv-empty>{{ i.t('common.loading') }}</nv-empty>
      } @else if (!list.data()!.length) {
        <nv-empty>{{ i.t(q() || direction() || status() !== 'WAITING' ? 'fin.chq.noMatch' : 'fin.chq.none') }}</nv-empty>
      } @else {
        <ul class="m-0 list-none p-0">
          @for (c of list.data(); track c.id) {
            <li class="border-b border-line last:border-b-0 hover:bg-sunken/50">
              <a class="flex flex-wrap items-start gap-x-6 gap-y-1 px-5 py-3 text-ink no-underline" [routerLink]="['/accounting/cheques', c.id]">
                <span class="min-w-0 flex-[1_1_240px]">
                  <span class="block font-semibold"><bdi>{{ c.party }}</bdi></span>
                  <span class="block text-[13px] text-ink-muted">{{ i.t('fin.chq.' + c.direction) }} · <bdi dir="ltr">{{ c.number }}</bdi> · <bdi>{{ c.direction === 'OUT' && c.bankAccount ? b.name(c.bankAccount) : c.bank }}</bdi></span>
                  @if (c.remind; as r) {
                    <span class="block text-[13px]">{{ i.t('fin.chq.remindOn', { at: i.dt(r.at), reason: r.reason }) }}</span>
                  }
                </span>
                <span class="flex flex-col items-end gap-1 max-sm:items-start">
                  <span class="tabular font-semibold"><bdi dir="ltr">{{ egp(c.amount) }}</bdi></span>
                  <span class="text-[13px]" [class]="c.due ? 'font-medium text-urgent' : 'text-ink-muted'">{{ i.t('fin.chq.due') }}: {{ b.day(c.dueDate) }}</span>
                  <span class="chip" [class]="tone[c.status]">{{ i.t('fin.chq.status.' + c.status) }}</span>
                </span>
              </a>
            </li>
          }
        </ul>
        <nv-load-more class="border-t border-line" [shown]="list.data()!.length" [hasMore]="list.hasMore()" [loading]="list.loadingMore()" (more)="list.loadMore()" />
      }
    </section>
  `,
})
export class ChequesPage {
  protected readonly b = inject(Books);
  protected readonly i = this.b.i;
  protected readonly egp = fmtEgp;
  protected readonly tone = CHEQUE_TONE;
  protected readonly directions = CHEQUE_DIRECTIONS;
  protected readonly q = signal('');
  protected readonly direction = signal<ChequeDirection | ''>('');
  protected readonly status = signal<ChequeStatus | ''>('WAITING');
  private readonly qd = debounced(this.q);
  protected readonly sum = query(() => ['fin-cheque-summary'], () => api.finance.chequeSummary());
  protected readonly list = pagedQuery(
    () => ['fin-cheques', this.direction(), this.status(), this.qd()],
    (_k, cursor) => api.finance.cheques({ direction: this.direction() || undefined, status: this.status() || undefined, q: this.qd() || undefined, cursor }),
  );
  protected readonly sides: SelectOption[] = [{ value: '', label: this.i.t('fin.chq.all') }, ...CHEQUE_DIRECTIONS.map((d) => ({ value: d, label: this.i.t('fin.chq.' + d) }))];
  protected readonly statuses: SelectOption[] = [
    { value: '', label: `${this.i.t('common.status')}: ${this.i.t('fin.all')}` },
    ...CHEQUE_STATUSES.filter((s) => s !== 'NEW').map((s) => ({ value: s, label: this.i.t('fin.chq.status.' + s) })),
  ];

  protected show(d: ChequeDirection) {
    this.direction.set(this.direction() === d ? '' : d);
    this.status.set('WAITING');
  }
}

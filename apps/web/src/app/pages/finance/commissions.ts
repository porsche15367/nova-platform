import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { fmtEgp, fmtPercent, type CommissionPart, type CommissionView } from '@nova/shared';
import { api, debounced, pagedQuery, query } from '../../core/api';
import { Empty, Notice, Stat } from '../../ui/ui';
import { LoadMore } from '../../ui/paging';
import { Books } from './books';

const VIEWS = ['READY', 'OWED', 'DEVELOPERS', 'WAITING', 'MISSING', 'SHARES', 'VAT'] as const;

/** Nova's commission: what to record, and what each developer owes. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, RouterLink, Empty, LoadMore, Notice, Stat],
  host: { class: 'contents' },
  template: `
    @if (sum.data(); as s) {
      <section class="grid grid-cols-4 gap-4 max-lg:grid-cols-2">
        <nv-stat [label]="i.t('fin.com.owed')" [value]="egp(s.owed)" />
        <nv-stat [label]="i.t('fin.com.late')" [value]="egp(s.late)" [tone]="s.late ? 'urgent' : undefined" />
        <nv-stat [label]="i.t('fin.com.ready')" [value]="s.ready" />
        <nv-stat [label]="i.t('fin.com.missing')" [value]="s.missing" />
      </section>
      @if (s.books !== s.owed) {
        <nv-notice tone="warn">{{ i.t('fin.com.gap', { books: signed(s.books), deals: egp(s.owed) }) }}</nv-notice>
      }
    }
    <div class="flex flex-wrap gap-3">
      @if (b.canWrite()) {
        <a class="btn btn-primary" routerLink="/accounting/commissions/receive">{{ i.t('fin.com.receive') }}</a>
      }
      <a class="btn btn-secondary" routerLink="/accounting/commissions/pay-team">{{ i.t(b.canWrite() ? 'fin.com.pay.link' : 'fin.com.pay.title') }}@if (sum.data()?.payTeam; as n) { ({{ n }}) }</a>
      <a class="btn btn-secondary" routerLink="/accounting/commissions/expected">{{ i.t('fin.com.exp.link') }}</a>
      <a class="btn btn-secondary" routerLink="/accounting/commissions/agreements">{{ i.t('fin.com.agreements') }}</a>
      <a class="btn btn-secondary" routerLink="/accounting/commissions/team">{{ i.t('fin.com.team.link') }}</a>
    </div>
    <section class="panel min-w-0 overflow-hidden">
      <div class="flex flex-wrap items-center gap-3 border-b border-line px-5 py-3">
        <div class="flex flex-wrap gap-2" role="group" [attr.aria-label]="i.t('fin.com.which')">
          @for (v of views; track v) {
            <button type="button" class="btn btn-sm" [class]="view() === v ? 'btn-primary' : 'btn-secondary'" [attr.aria-pressed]="view() === v" (click)="view.set(v)">{{ i.t('fin.com.view.' + v) }}@if (count(v); as n) { ({{ n }}) }</button>
          }
        </div>
        @if (view() !== 'DEVELOPERS') {
          <input class="input w-72 max-sm:w-full" type="search" [placeholder]="i.t('fin.com.search')" [attr.aria-label]="i.t('fin.com.search')" [(ngModel)]="q" />
        }
      </div>
      @let shown = view() === 'DEVELOPERS' ? developers : list;
      @if (shown.error() && !shown.data()) {
        <nv-notice tone="error" class="m-4">{{ b.error(shown.error()) }}</nv-notice>
      } @else if (!shown.data()) {
        <nv-empty>{{ i.t('common.loading') }}</nv-empty>
      } @else if (view() === 'DEVELOPERS') {
        <ul class="m-0 list-none p-0">
          @for (d of developers.data(); track d.developer) {
            <li class="flex flex-wrap items-center gap-x-6 gap-y-2 border-b border-line px-5 py-3 last:border-b-0">
              <span class="min-w-0 flex-[1_1_240px]">
                <span class="block font-semibold"><bdi>{{ d.developer ?? i.t('fin.com.noDeveloper') }}</bdi></span>
                <span class="block text-[13px] text-ink-muted">{{ i.t('fin.com.partsN', { n: d.parts }) }} · {{ i.t('fin.com.oldest', { day: b.day(d.oldestDue) }) }}</span>
              </span>
              <span class="flex flex-col items-end gap-1 max-sm:items-start">
                <span class="tabular font-semibold"><bdi dir="ltr">{{ egp(d.owed) }}</bdi></span>
                @if (d.late) {
                  <span class="tabular text-[13px] font-medium text-urgent">{{ i.t('fin.com.lateSum', { amount: egp(d.late) }) }}</span>
                }
              </span>
              @if (b.canWrite()) {
                <a class="btn btn-sm btn-secondary" routerLink="/accounting/commissions/receive" [queryParams]="{ developer: d.developer ?? '' }">{{ i.t('fin.com.receive') }}</a>
              }
            </li>
          } @empty {
            <li><nv-empty>{{ i.t('fin.com.none.DEVELOPERS') }}</nv-empty></li>
          }
        </ul>
      } @else {
        <ul class="m-0 list-none p-0">
          @for (r of list.data(); track r.part?.id ?? r.dealId) {
            <li class="border-b border-line last:border-b-0 hover:bg-sunken/50">
              <a class="flex flex-wrap items-start gap-x-6 gap-y-1 px-5 py-3 text-ink no-underline" [routerLink]="['/accounting/commissions/deals', r.dealId]">
                <span class="min-w-0 flex-[1_1_240px]">
                  <span class="block font-semibold"><bdi>{{ r.developer ?? i.t('fin.com.noDeveloper') }}</bdi></span>
                  <span class="block text-[13px] text-ink-muted"><bdi>{{ r.unit }}</bdi>@if (r.project) { · <bdi>{{ r.project }}</bdi> } · <bdi>{{ r.clientName }}</bdi></span>
                </span>
                <span class="flex flex-col items-end gap-1 max-sm:items-start">
                  @if (r.part; as p) {
                    <span class="tabular font-semibold"><bdi dir="ltr">{{ egp(view() === 'SHARES' ? p.amount : view() === 'VAT' ? p.vatMissing : p.left) }}</bdi></span>
                    @if (view() !== 'SHARES' && view() !== 'VAT' && p.state === 'EARNED' && p.received) {
                      <span class="tabular text-[13px] text-ink-muted">{{ i.t('fin.com.leftOf', { left: egp(p.left), total: egp(p.amount + p.vat) }) }}</span>
                    }
                    <span class="text-[13px]" [class]="p.daysLate ? 'font-medium text-urgent' : 'text-ink-muted'">{{ line(p) }}</span>
                  } @else {
                    <span class="link">{{ i.t('fin.com.setIt') }}</span>
                  }
                </span>
              </a>
            </li>
          } @empty {
            <li><nv-empty>{{ i.t(q() ? 'fin.com.noMatch' : 'fin.com.none.' + view()) }}</nv-empty></li>
          }
        </ul>
        <nv-load-more class="border-t border-line" [shown]="list.data()!.length" [hasMore]="list.hasMore()" [loading]="list.loadingMore()" (more)="list.loadMore()" />
      }
    </section>
  `,
})
export class CommissionsPage {
  protected readonly b = inject(Books);
  protected readonly i = this.b.i;
  protected readonly egp = fmtEgp;
  /** Kept left to right, so a minus stays in front of its number in Arabic. */
  protected signed = (n: number) => `\u2066${fmtEgp(n)}\u2069`;
  protected readonly views = VIEWS;
  protected readonly view = signal<(typeof VIEWS)[number]>(VIEWS.find((v) => v === inject(ActivatedRoute).snapshot.queryParamMap.get('view')) ?? 'READY');
  protected count = (v: string) => (v === 'SHARES' ? this.sum.data()?.shares : v === 'VAT' ? this.sum.data()?.vat : 0);
  protected readonly q = signal('');
  private readonly qd = debounced(this.q);
  protected readonly sum = query(() => ['fin-com-summary'], () => api.finance.commissionSummary());
  protected readonly developers = query(() => (this.view() === 'DEVELOPERS' ? ['fin-com-developers'] : null), () => api.finance.commissionDevelopers());
  protected readonly list = pagedQuery(
    () => (this.view() === 'DEVELOPERS' ? null : ['fin-com', this.view(), this.qd()]),
    (_k, cursor) => api.finance.commissions({ view: this.view() as CommissionView, q: this.qd() || undefined, cursor }),
    { idOf: (r) => r.part?.id ?? r.dealId },
  );
  protected line = (p: CommissionPart) => partLine(this.b, p);
}

/** Where a part stands, in one line. */
export function partLine(b: Books, p: CommissionPart): string {
  if (p.state === 'READY') return p.earnedOn ? b.i.t('fin.com.reached', { day: b.day(p.earnedOn) }) : b.i.t('fin.com.reachedNow');
  if (p.daysLate) return b.i.t('fin.com.lateBy', { n: p.daysLate, day: b.day(p.dueDate!) });
  if (p.state === 'EARNED') return b.i.t('fin.com.due', { day: b.day(p.dueDate!) });
  return partWhen(b, p.clientPercent);
}
export const partWhen = (b: Books, clientPercent: number) => (clientPercent ? b.i.t('fin.com.when', { p: fmtPercent(clientPercent) }) : b.i.t('fin.com.atContract'));

/** What to read again after commission or money moved. */
export const COMMISSION_KEYS = ['fin-com', 'fin-com-summary', 'fin-com-developers', 'fin-com-deal', 'fin-com-expected', 'fin-team-rates', 'fin-team-owed', 'fin-team-one', 'fin-entries', 'fin-entry', 'fin-accounts', 'fin-history', 'fin-cheques', 'fin-cheque-summary'] as const;

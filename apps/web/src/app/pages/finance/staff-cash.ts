import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { fmtEgp } from '@nova/shared';
import { api, debounced, query } from '../../core/api';
import { Empty, Notice, Stat } from '../../ui/ui';
import { Books } from './books';

/** Cash people hold for the company (عهدة), the soonest to settle first. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, RouterLink, Empty, Notice, Stat],
  host: { class: 'contents' },
  template: `
    @if (sum.data(); as s) {
      <section class="grid grid-cols-3 gap-4 max-sm:grid-cols-2">
        <nv-stat [label]="i.t('fin.staff.open')" [value]="egp(s.left)" />
        <nv-stat [label]="i.t('fin.staff.people')" [value]="s.open" />
        <nv-stat [label]="i.t('fin.staff.late')" [value]="s.late" [tone]="s.late ? 'urgent' : undefined" />
      </section>
      @if (s.books !== s.left) {
        <nv-notice tone="warn">{{ i.t('fin.staff.gap', { books: egp(s.books), left: egp(s.left) }) }}</nv-notice>
      }
    }
    <section class="panel min-w-0 overflow-hidden">
      <div class="flex flex-wrap items-center gap-3 border-b border-line px-5 py-3">
        <div class="flex gap-2" role="group" [attr.aria-label]="i.t('fin.staff.which')">
          @for (v of [false, true]; track v) {
            <button type="button" class="btn btn-sm" [class]="all() === v ? 'btn-primary' : 'btn-secondary'" [attr.aria-pressed]="all() === v" (click)="all.set(v)">{{ i.t(v ? 'fin.staff.all' : 'fin.staff.people') }}</button>
          }
        </div>
        <input class="input w-72 max-sm:w-full" type="search" [placeholder]="i.t('fin.staff.search')" [attr.aria-label]="i.t('fin.staff.search')" [(ngModel)]="q" />
        @if (b.canWrite()) {
          <a class="btn btn-primary ms-auto" routerLink="/accounting/payments/new" [queryParams]="{ staff: 1 }">{{ i.t('fin.staff.give') }}</a>
        }
      </div>
      @if (list.error() && !list.data()) {
        <nv-notice tone="error" class="m-4">{{ b.error(list.error()) }}</nv-notice>
      } @else if (!list.data()) {
        <nv-empty>{{ i.t('common.loading') }}</nv-empty>
      } @else {
        <ul class="m-0 list-none p-0">
          @for (s of list.data(); track s.paymentId) {
            <li class="border-b border-line last:border-b-0 hover:bg-sunken/50">
              <a class="flex flex-wrap items-start gap-x-6 gap-y-1 px-5 py-3 text-ink no-underline" [routerLink]="['/accounting/staff-cash', s.paymentId]">
                <span class="min-w-0 flex-[1_1_240px]">
                  <span class="block font-semibold"><bdi>{{ s.name }}</bdi></span>
                  <span class="block text-[13px] text-ink-muted"><bdi>{{ s.memo }}</bdi></span>
                </span>
                <span class="flex flex-col items-end gap-1 max-sm:items-start">
                  <span class="tabular font-semibold"><bdi dir="ltr">{{ egp(s.left || s.amount) }}</bdi></span>
                  @if (!s.left) {
                    <span class="chip bg-positive-soft text-positive">{{ i.t('fin.staff.done') }}</span>
                  } @else {
                    @if (s.left < s.amount) {
                      <span class="tabular text-[13px] text-ink-muted">{{ i.t('fin.staff.leftOf', { left: egp(s.left), total: egp(s.amount) }) }}</span>
                    }
                    <span class="text-[13px]" [class]="s.late ? 'font-medium text-urgent' : 'text-ink-muted'">{{ i.t('fin.staff.by', { day: b.day(s.settleBy) }) }}</span>
                  }
                </span>
              </a>
            </li>
          } @empty {
            <li><nv-empty>{{ i.t(q() || all() ? 'fin.staff.noMatch' : 'fin.staff.none') }}</nv-empty></li>
          }
        </ul>
      }
    </section>
  `,
})
export class StaffCashPage {
  protected readonly b = inject(Books);
  protected readonly i = this.b.i;
  protected readonly egp = fmtEgp;
  protected readonly all = signal(false);
  protected readonly q = signal('');
  private readonly qd = debounced(this.q);
  protected readonly sum = query(() => ['fin-staff-summary'], () => api.finance.staffCashSummary());
  protected readonly list = query(() => ['fin-staff', this.all(), this.qd()], () => api.finance.staffCash({ all: this.all() || undefined, q: this.qd() || undefined }));
}

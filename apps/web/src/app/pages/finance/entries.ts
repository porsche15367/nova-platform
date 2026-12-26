import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { fmtEgp, type EntryItem, type EntryStatus } from '@nova/shared';
import { api, debounced, pagedQuery } from '../../core/api';
import { LoadMore } from '../../ui/paging';
import { Select, type SelectOption } from '../../ui/select';
import { Empty, Notice } from '../../ui/ui';
import { Books } from './books';

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, RouterLink, Empty, LoadMore, Notice, Select],
  host: { class: 'contents' },
  template: `
    <section class="panel min-w-0 overflow-hidden">
      <div class="flex flex-wrap items-center gap-3 border-b border-line px-5 py-3">
        <input class="input w-64 max-sm:w-full" type="search" [placeholder]="i.t('fin.searchEntries')" [attr.aria-label]="i.t('fin.searchEntries')" [(ngModel)]="q" />
        <nv-select class="w-44" [ariaLabel]="i.t('common.status')" [options]="statuses" [(ngModel)]="status" />
        @if (b.canWrite()) {
          <a class="btn btn-primary ms-auto" routerLink="/accounting/entries/new">{{ i.t('fin.newEntry') }}</a>
        }
      </div>
      @if (list.error() && !list.data()) {
        <nv-notice tone="error" class="m-4">{{ b.error(list.error()) }}</nv-notice>
      } @else if (!list.data()) {
        <nv-empty>{{ i.t('common.loading') }}</nv-empty>
      } @else if (!list.data()!.length) {
        <nv-empty>{{ q() || status() ? i.t('fin.noMatch') : i.t('fin.noEntries') }}</nv-empty>
      } @else {
        <div class="overflow-x-auto">
          <table class="table-std">
            <thead>
              <tr>
                <th>{{ i.t('fin.number') }}</th>
                <th>{{ i.t('fin.date') }}</th>
                <th>{{ i.t('fin.memo') }}</th>
                <th class="text-end!">{{ i.t('fin.total') }}</th>
                <th>{{ i.t('common.status') }}</th>
              </tr>
            </thead>
            <tbody>
              @for (e of list.data(); track e.id) {
                <tr class="cursor-pointer" (click)="open(e)">
                  <td>{{ e.number ?? '—' }}</td>
                  <td class="whitespace-nowrap">{{ b.day(e.date) }}</td>
                  <td class="min-w-48">
                    <a class="font-semibold text-ink no-underline" [routerLink]="['/accounting/entries', e.id]" (click)="$event.stopPropagation()"><bdi>{{ b.text(e.memo) }}</bdi></a>
                    @if (e.reverses; as r) {
                      <span class="block text-xs text-ink-muted">{{ i.t('fin.reversesN', { n: r.number }) }}</span>
                    }
                  </td>
                  <td class="text-end font-semibold whitespace-nowrap"><bdi dir="ltr">{{ egp(e.total) }}</bdi></td>
                  <td class="whitespace-nowrap">
                    <span class="chip" [class]="tone(e)">{{ label(e) }}</span>
                  </td>
                </tr>
              }
            </tbody>
          </table>
        </div>
        <nv-load-more class="border-t border-line" [shown]="list.data()!.length" [hasMore]="list.hasMore()" [loading]="list.loadingMore()" (more)="list.loadMore()" />
      }
    </section>
  `,
})
export class EntriesPage {
  protected readonly b = inject(Books);
  protected readonly i = this.b.i;
  private readonly router = inject(Router);
  protected readonly egp = fmtEgp;
  protected readonly q = signal('');
  protected readonly status = signal<EntryStatus | ''>('');
  private readonly qd = debounced(this.q);
  protected readonly list = pagedQuery(
    () => ['fin-entries', this.status(), this.qd()],
    (_k, cursor) => api.finance.entries({ status: this.status() || undefined, q: this.qd() || undefined, cursor }),
  );
  protected readonly statuses: SelectOption[] = [
    { value: '', label: `${this.i.t('common.status')}: ${this.i.t('fin.all')}` },
    { value: 'DRAFT', label: this.i.t('fin.draft') },
    { value: 'POSTED', label: this.i.t('fin.posted') },
  ];

  protected label(e: EntryItem) {
    return this.i.t(e.status === 'DRAFT' ? 'fin.draft' : e.reversedBy ? 'fin.reversed' : e.source === 'REVERSAL' ? 'fin.reversal' : e.source === 'OPENING' ? 'fin.opening' : 'fin.posted');
  }
  protected tone(e: EntryItem) {
    return e.status === 'DRAFT' ? 'bg-clock-soft! text-clock-ink!' : e.reversedBy || e.source === 'REVERSAL' ? '' : 'bg-positive-soft! text-positive!';
  }
  protected open(e: EntryItem) {
    void this.router.navigate(['/accounting/entries', e.id]);
  }
}

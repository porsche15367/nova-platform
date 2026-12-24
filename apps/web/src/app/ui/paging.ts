import { ChangeDetectionStrategy, Component, inject, input, output } from '@angular/core';
import { I18n } from '../core/i18n';

/**
 * The foot of a "Load more" list: "Showing 50 of 312" and the button. The spinner sits inside the button so
 * nothing jumps; once everything is in, the button goes and "All 312 shown" stays.
 */
@Component({
  selector: 'nv-load-more',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-wrap items-center justify-center gap-3 p-3 empty:hidden text-sm text-ink-muted' },
  template: `
    @if (hasMore()) {
      <span aria-live="polite">{{ total() != null ? i.t('paging.showing', { n: shown(), total: total()! }) : i.t('paging.showingN', { n: shown() }) }}</span>
      <button type="button" class="btn btn-secondary inline-flex items-center gap-2" [attr.aria-busy]="loading()" (click)="!loading() && more.emit()">
        <span aria-hidden="true" class="h-4 w-4 rounded-full border-2 border-current border-t-transparent" [class.animate-spin]="loading()" [class.invisible]="!loading()"></span>
        {{ i.t('paging.loadMore') }}
      </button>
    } @else if (shown() > 0 && (total() ?? shown()) > pageSize()) {
      <span aria-live="polite">{{ i.t('paging.allShown', { n: total() ?? shown() }) }}</span>
    }
  `,
})
export class LoadMore {
  protected readonly i = inject(I18n);
  readonly shown = input.required<number>();
  readonly total = input<number | null>(null);
  readonly hasMore = input.required<boolean>();
  readonly loading = input(false);
  /** "All N shown" only once there was more than one page. */
  readonly pageSize = input(50);
  readonly more = output<void>();
}

/** Numbered pages for Deals and Finance: "Page 3 of 7" with previous and next. */
@Component({
  selector: 'nv-pager',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-wrap items-center justify-center gap-3 p-3 text-sm text-ink-muted' },
  template: `
    <button type="button" class="btn btn-secondary" [disabled]="page() <= 1 || loading()" [attr.aria-label]="i.t('paging.prev')" (click)="go.emit(page() - 1)">
      <span aria-hidden="true" class="rtl:rotate-180 inline-block">‹</span>
    </button>
    <span aria-live="polite">{{ pages() != null ? i.t('paging.page', { n: page(), total: pages()! }) : i.t('paging.pageN', { n: page() }) }}</span>
    <button type="button" class="btn btn-secondary" [disabled]="!hasNext() || loading()" [attr.aria-label]="i.t('paging.next')" (click)="go.emit(page() + 1)">
      <span aria-hidden="true" class="rtl:rotate-180 inline-block">›</span>
    </button>
  `,
})
export class Pager {
  protected readonly i = inject(I18n);
  readonly page = input.required<number>();
  readonly pages = input<number | null>(null);
  readonly hasNext = input.required<boolean>();
  readonly loading = input(false);
  readonly go = output<number>();
}

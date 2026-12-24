import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink, RouterOutlet } from '@angular/router';
import { filter, map } from 'rxjs';
import { addMonths } from '@nova/shared';
import { api, QueryRegistry } from '../../core/api';
import { financeTitle } from '../../core/finance-nav';
import { Flash } from '../../ui/flash';
import { Select, type SelectOption } from '../../ui/select';
import { Empty, Notice, PageHeader } from '../../ui/ui';
import { Books, today } from './books';

/** The accounting section: set the books up once, then its pages, which the side menu lists. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, RouterOutlet, Empty, Notice, PageHeader, Select],
  providers: [Books],
  host: { class: 'contents' },
  template: `
    <nv-page-header [title]="title()" [subtitle]="b.canWrite() ? undefined : i.t('fin.readOnly')" />
    @if (b.q.error() && !b.q.data()) {
      <nv-notice tone="error">{{ b.error(b.q.error()) }}</nv-notice>
    } @else if (!b.q.data()) {
      <nv-empty>{{ i.t('common.loading') }}</nv-empty>
    } @else if (!b.books() && !b.canWrite()) {
      <nv-empty>{{ i.t('fin.setupWait') }}</nv-empty>
    } @else {
      @if (!b.books() || moving()) {
        <section class="panel flex max-w-xl flex-col gap-4 p-5">
          <h2 class="m-0 text-lg font-semibold">{{ b.books() ? i.t('fin.changeStart') : i.t('fin.setupTitle') }}</h2>
          @if (!b.books()) {
            <p class="m-0 text-ink-muted">{{ i.t('fin.setupBody') }}</p>
          }
          <label class="field">{{ i.t('fin.startMonth') }}<nv-select class="w-60 max-w-full" [options]="starts()" [value]="start()" (valueChange)="start.set($event)" /></label>
          <p class="m-0 text-[13px] text-ink-muted">{{ i.t('fin.setupHint') }}</p>
          @if (error()) {
            <nv-notice tone="error">{{ error() }}</nv-notice>
          }
          <div class="flex gap-2">
            <button type="button" class="btn btn-primary" [disabled]="busy()" (click)="save()">{{ b.books() ? i.t('common.save') : i.t('fin.setupGo') }}</button>
            @if (moving()) {
              <button type="button" class="btn btn-ghost" (click)="moving.set(false)">{{ i.t('common.cancel') }}</button>
            }
          </div>
        </section>
      }
      @if (b.books(); as books) {
        @if (b.canWrite() && books.canChangeStart && !moving()) {
          <section class="panel flex flex-wrap items-center gap-4 p-5">
            <div class="min-w-0 flex-[1_1_320px]">
              <h2 class="m-0 text-lg font-semibold">{{ i.t('fin.openingTitle') }}</h2>
              <p class="m-0 text-ink-muted">{{ i.t('fin.openingBody', { date: b.day(books.openingDate) }) }}</p>
            </div>
            <div class="flex flex-wrap gap-2">
              <a class="btn btn-primary" [routerLink]="['/accounting/entries', books.openingEntryId ?? 'opening']">{{ books.openingEntryId ? i.t('fin.openingDraft') : i.t('fin.openingAdd') }}</a>
              <button type="button" class="btn btn-secondary" (click)="move(books.startMonth)">{{ i.t('fin.changeStart') }}</button>
            </div>
          </section>
        }
        <router-outlet class="hidden" />
      }
    }
  `,
})
export class FinancePage {
  protected readonly b = inject(Books);
  protected readonly i = this.b.i;
  private readonly flash = inject(Flash);
  private readonly registry = inject(QueryRegistry);
  private readonly router = inject(Router);
  private readonly url = toSignal(this.router.events.pipe(filter((e) => e instanceof NavigationEnd), map(() => this.router.url)), { initialValue: this.router.url });
  /** Each page goes by its name in the side menu. */
  protected readonly title = computed(() => this.i.t((this.b.books() && financeTitle(this.url())) || 'nav.finance'));
  protected readonly start = signal(today().slice(0, 7));
  protected readonly moving = signal(false);
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  /** Two years back to one ahead. */
  protected readonly starts = computed<SelectOption[]>(() =>
    Array.from({ length: 37 }, (_, n) => addMonths(today().slice(0, 7), 12 - n)).map((m) => ({ value: m, label: this.b.month(m) })),
  );

  protected move(current: string) {
    this.start.set(current);
    this.moving.set(true);
  }

  protected async save() {
    this.busy.set(true);
    this.error.set('');
    try {
      const existed = !!this.b.books();
      const r = await api.finance.start(this.start());
      this.b.q.set(r);
      this.moving.set(false);
      this.registry.invalidate('fin-books', 'fin-entries', 'fin-months', 'fin-entry', 'fin-history');
      if (existed) this.flash.show(this.i.t('fin.startChanged', { month: this.b.month(r.books.startMonth) }));
    } catch (e) {
      this.error.set(this.b.error(e));
    } finally {
      this.busy.set(false);
    }
  }
}

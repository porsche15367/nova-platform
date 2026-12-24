import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { addMonths } from '@nova/shared';
import { api, query, QueryRegistry } from '../../core/api';
import { Session } from '../../core/session';
import { Flash } from '../../ui/flash';
import { Select, type SelectOption } from '../../ui/select';
import { Empty, Notice, PageHeader } from '../../ui/ui';
import { Books, today } from './books';

const TABS = ['entries', 'payments', 'suppliers', 'commissions', 'staff-cash', 'cheques', 'bank', 'summary', 'reports', 'taxes', 'tree', 'balance', 'months', 'history'] as const;

/** The accounting section: set the books up once, then the tabs. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, RouterLinkActive, RouterOutlet, Empty, Notice, PageHeader, Select],
  providers: [Books],
  host: { class: 'contents' },
  template: `
    <nv-page-header [title]="i.t('fin.title')" [subtitle]="b.canWrite() ? undefined : i.t('fin.readOnly')" />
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
        <nav class="nv-chips flex overflow-x-auto border-b border-line" [attr.aria-label]="i.t('fin.title')">
          @for (t of tabs; track t) {
            <a class="nv-tab border-transparent text-ink-muted no-underline hover:text-ink" [routerLink]="'/accounting/' + t" routerLinkActive="border-action! text-action!" ariaCurrentWhenActive="page">{{ i.t('fin.tabs.' + t) }}
              @if (t === 'payments' && b.approver.data()?.pending; as n) {
                <span class="rounded-full px-2 text-xs font-semibold" [class]="b.approver.data()!.canApprove ? 'bg-urgent text-urgent-ink' : 'bg-clock-soft text-clock-ink'"><span class="sr-only">{{ i.t('fin.payStatus.PENDING') }}: </span>{{ n }}</span>
              }
              @if (t === 'commissions' && b.canWrite() && commissions.data()?.ready; as n) {
                <span class="rounded-full bg-clock-soft px-2 text-xs font-semibold text-clock-ink"><span class="sr-only">{{ i.t('fin.com.ready') }}: </span>{{ n }}</span>
              }
              @if (t === 'staff-cash' && b.canWrite() && staff.data()?.late; as n) {
                <span class="rounded-full bg-clock-soft px-2 text-xs font-semibold text-clock-ink"><span class="sr-only">{{ i.t('fin.staff.late') }}: </span>{{ n }}</span>
              }
              @if (t === 'cheques' && b.canWrite() && dueCheques(); as n) {
                <span class="rounded-full bg-clock-soft px-2 text-xs font-semibold text-clock-ink">{{ n }}</span>
              }
            </a>
          }
        </nav>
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
  /** Commissions come from deals, so only a company that sells has them. */
  private readonly sells = inject(Session).modules().has('brokerage');
  protected readonly tabs = TABS.filter((t) => t !== 'commissions' || this.sells);
  private readonly cheques = query(() => (this.b.books() ? ['fin-cheque-summary'] : null), () => api.finance.chequeSummary());
  protected readonly dueCheques = computed(() => (this.cheques.data() ? this.cheques.data()!.IN.due + this.cheques.data()!.OUT.due : 0));
  protected readonly commissions = query(() => (this.sells && this.b.books() ? ['fin-com-summary'] : null), () => api.finance.commissionSummary());
  protected readonly staff = query(() => (this.b.books() ? ['fin-staff-summary'] : null), () => api.finance.staffCashSummary());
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
      this.registry.invalidate('fin-entries', 'fin-months', 'fin-entry', 'fin-history');
      if (existed) this.flash.show(this.i.t('fin.startChanged', { month: this.b.month(r.books.startMonth) }));
    } catch (e) {
      this.error.set(this.b.error(e));
    } finally {
      this.busy.set(false);
    }
  }
}

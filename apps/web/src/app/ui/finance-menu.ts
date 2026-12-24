import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink, RouterLinkActive } from '@angular/router';
import { filter, map } from 'rxjs';
import { api, query } from '../core/api';
import { FINANCE_HOME, FINANCE_NAV, under, type FinanceGroup, type FinancePageLink } from '../core/finance-nav';
import { Session } from '../core/session';
import { Books } from '../pages/finance/books';
import { Icon } from './icons';

const OPEN = 'nova.finance-menu';

/** The Finance section of the main menu: a start page, and four groups that open and close. */
@Component({
  selector: 'nv-finance-menu',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon, RouterLink, RouterLinkActive],
  providers: [Books],
  host: { class: 'my-2 flex flex-col gap-1 border-y border-line py-3', role: 'group', '[attr.aria-label]': "i.t('nav.finance')" },
  template: `
    <div class="px-3 pb-1 text-[13px] font-semibold text-ink" aria-hidden="true">{{ i.t('nav.finance') }}</div>
    <a [routerLink]="home" routerLinkActive="bg-action-soft font-semibold text-action! hover:bg-action-soft!" ariaCurrentWhenActive="page" class="flex min-h-11 items-center gap-3 rounded-lg px-3 font-medium text-ink-muted no-underline transition-colors duration-150 hover:bg-sunken hover:text-ink">
      <nv-icon name="check" />{{ i.t('nav.finHome') }}
    </a>
    @for (g of groups; track g.key) {
      @let shown = open().has(g.key);
      <button type="button" class="flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-lg border-0 bg-transparent px-3 text-start font-medium text-ink-muted transition-colors duration-150 hover:bg-sunken hover:text-ink" [attr.aria-expanded]="shown" (click)="toggle(g.key)">
        <nv-icon [name]="g.icon" />
        <span class="min-w-0 flex-1">{{ i.t('nav.fin.' + g.key) }}</span>
        @if (!shown && total(g); as n) {
          <span class="rounded-full px-2 text-xs font-semibold" [class]="urgent(g) ? 'bg-urgent text-urgent-ink' : 'bg-clock-soft text-clock-ink'">{{ n }}</span>
        }
        <nv-icon name="chevron" [size]="16" class="transition-transform" [class]="shown ? '' : '-rotate-90 rtl:rotate-90'" />
      </button>
      @if (shown) {
        @for (p of g.pages; track p.href) {
          <a [routerLink]="p.href" routerLinkActive="bg-action-soft font-semibold text-action! hover:bg-action-soft!" ariaCurrentWhenActive="page" class="flex min-h-10 items-center gap-3 rounded-lg ps-11 pe-3 font-medium text-ink-muted no-underline transition-colors duration-150 hover:bg-sunken hover:text-ink max-lg:min-h-11">
            {{ i.t(p.label) }}
            @if (count(p); as n) {
              <span class="ms-auto rounded-full px-2 text-xs font-semibold" [class]="p.badge === 'payments' && mine() ? 'bg-urgent text-urgent-ink' : 'bg-clock-soft text-clock-ink'">{{ n }}</span>
            }
          </a>
        }
      }
    }
  `,
})
export class FinanceMenu {
  private readonly b = inject(Books);
  protected readonly i = this.b.i;
  private readonly modules = inject(Session).modules();
  private readonly router = inject(Router);
  protected readonly home = FINANCE_HOME;
  protected readonly groups = FINANCE_NAV.map((g) => ({ ...g, pages: g.pages.filter((p) => !p.module || this.modules.has(p.module)) }));

  private readonly url = toSignal(this.router.events.pipe(filter((e) => e instanceof NavigationEnd), map(() => this.router.url)), { initialValue: this.router.url });
  /** Remembered on this device. The accountant starts with the two groups used every day. */
  protected readonly open = signal<ReadonlySet<string>>(new Set(localStorage.getItem(OPEN)?.split(',') ?? (this.b.canWrite() ? ['in', 'out'] : [])));

  // What waits for the accountant. The CEO and the GM only see payments that wait for approval.
  private readonly works = computed(() => this.b.canWrite() && !!this.b.books());
  private readonly every = { refreshMs: 60_000 };
  private readonly collect = query(() => (this.b.canWrite() ? ['collect-summary'] : null), () => api.collections.summary(), this.every);
  private readonly commissions = query(() => (this.works() && this.modules.has('brokerage') ? ['fin-com-summary'] : null), () => api.finance.commissionSummary(), this.every);
  private readonly staff = query(() => (this.works() ? ['fin-staff-summary'] : null), () => api.finance.staffCashSummary(), this.every);
  private readonly cheques = query(() => (this.works() ? ['fin-cheque-summary'] : null), () => api.finance.chequeSummary(), this.every);
  /** The reader decides on payments, so the ones waiting are theirs. */
  protected readonly mine = computed(() => !!this.b.approver.data()?.canApprove);

  constructor() {
    // The group of the page on screen is open, wherever the page was reached from.
    effect(() => {
      const g = this.groups.find((x) => x.pages.some((p) => under(this.url(), p.href)));
      if (g) untracked(() => this.open().has(g.key) || this.open.update((s) => new Set([...s, g.key])));
    });
  }

  protected toggle(key: string) {
    this.open.update((s) => {
      const next = new Set(s);
      if (!next.delete(key)) next.add(key);
      return next;
    });
    localStorage.setItem(OPEN, [...this.open()].join(','));
  }

  protected count(p: FinancePageLink): number {
    switch (p.badge) {
      case 'collect':
        return this.collect.data()?.now ?? 0;
      case 'commissions':
        return this.commissions.data()?.ready ?? 0;
      case 'payments':
        return this.b.approver.data()?.pending ?? 0;
      case 'staff':
        return this.staff.data()?.late ?? 0;
      case 'cheques': {
        const c = this.cheques.data();
        return c ? c.IN.due + c.OUT.due : 0;
      }
      default:
        return 0;
    }
  }
  protected total = (g: FinanceGroup) => g.pages.reduce((n, p) => n + this.count(p), 0);
  protected urgent = (g: FinanceGroup) => this.mine() && g.pages.some((p) => p.badge === 'payments' && this.count(p) > 0);
}

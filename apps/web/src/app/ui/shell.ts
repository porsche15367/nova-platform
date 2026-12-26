import { ChangeDetectionStrategy, Component, computed, DestroyRef, effect, ElementRef, inject, OnDestroy, OnInit, signal, viewChild } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { CdkTrapFocus } from '@angular/cdk/a11y';
import { filter, map } from 'rxjs';
import { CdkMenu, CdkMenuItem, CdkMenuTrigger } from '@angular/cdk/menu';
import type { ConnectedPosition } from '@angular/cdk/overlay';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { api, query } from '../core/api';
import { financeTitle } from '../core/finance-nav';
import { I18n } from '../core/i18n';
import { AlertSound, Live, notificationText } from '../core/live';
import { UrgentAlerts } from './urgent';
import { notificationLink, NotificationsMenu } from './notifications-menu';
import { CheckInBar } from './check-in';
import { FinanceMenu } from './finance-menu';
import { FlashHost } from './flash';
import { NotificationsStore } from '../core/notifications';
import { switchLocale, switchTheme } from '../core/prefs';
import { Session, type AnyRole } from '../core/session';
import { Icon, Logo, type IconName } from './icons';
import { Confirm } from './confirm';
import { Select, type SelectOption } from './select';

interface NavItem {
  href: string;
  label: string;
  icon: IconName;
  roles: AnyRole[];
  badge?: 'callbacks' | 'meetings' | 'alerts' | 'myLeads';
  /** Shown only when the active company runs this module. */
  module?: 'brokerage' | 'finance' | 'hr';
}

const NAV: NavItem[] = [
  { href: '/group', label: 'nav.group', icon: 'globe', roles: ['CEO'] },
  { href: '/insights', module: 'brokerage', label: 'nav.insights', icon: 'chart', roles: ['CEO', 'GM', 'DIRECTOR'] },
  { href: '/unit', module: 'brokerage', label: 'nav.unit', icon: 'chart', roles: ['SALES_MANAGER'] },
  { href: '/team', module: 'brokerage', label: 'nav.team', icon: 'chart', roles: ['TEAM_LEADER'] },
  { href: '/intake', module: 'brokerage', label: 'nav.intake', icon: 'inbox', roles: ['CEO', 'OPERATIONS', 'GM', 'ADMIN'] },
  { href: '/campaigns', module: 'brokerage', label: 'nav.campaigns', icon: 'megaphone', roles: ['CEO', 'OPERATIONS', 'GM', 'ADMIN'] },
  { href: '/leads', module: 'brokerage', label: 'nav.myLeads', icon: 'contact-card', roles: ['SALESMAN'], badge: 'myLeads' },
  { href: '/agenda', module: 'brokerage', label: 'nav.agenda', icon: 'clock', roles: ['SALESMAN', 'TEAM_LEADER', 'SALES_MANAGER'] },
  { href: '/callbacks', module: 'brokerage', label: 'nav.callbacks', icon: 'calendar', roles: ['SALESMAN'], badge: 'callbacks' },
  { href: '/meetings', module: 'brokerage', label: 'nav.meetings', icon: 'handshake', roles: ['CEO', 'GM', 'DIRECTOR', 'SALES_MANAGER', 'TEAM_LEADER', 'SALESMAN'], badge: 'meetings' },
  { href: '/my-deals', module: 'brokerage', label: 'nav.myDeals', icon: 'building', roles: ['SALESMAN'] },
  { href: '/performance', module: 'brokerage', label: 'nav.myPerformance', icon: 'chart', roles: ['SALESMAN'] },
  { href: '/all-leads', module: 'brokerage', label: 'nav.allLeads', icon: 'list', roles: ['CEO', 'GM', 'DIRECTOR', 'SALES_MANAGER', 'TEAM_LEADER', 'OPERATIONS', 'ADMIN'] },
  { href: '/inventory', module: 'brokerage', label: 'nav.inventory', icon: 'building-search', roles: ['CEO', 'GM', 'DIRECTOR', 'SALES_MANAGER', 'TEAM_LEADER', 'OPERATIONS', 'SALESMAN', 'ADMIN'] },
  { href: '/deals', module: 'brokerage', label: 'nav.deals', icon: 'wallet', roles: ['CEO', 'GM', 'DIRECTOR', 'SALES_MANAGER', 'TEAM_LEADER', 'FINANCE'] },
  { href: '/payment-plans', module: 'brokerage', label: 'nav.plans', icon: 'calendar', roles: ['OPERATIONS', 'ADMIN'] },
  // Shown as the Finance section, with its own groups.
  { href: '/accounting', module: 'finance', label: 'nav.finance', icon: 'book', roles: ['CEO', 'GM', 'FINANCE'] },
  { href: '/employees', module: 'hr', label: 'nav.hr', icon: 'id-card', roles: ['CEO', 'HR'] },
  { href: '/attendance', module: 'hr', label: 'nav.attendance', icon: 'clock', roles: ['CEO', 'HR', 'GM', 'DIRECTOR', 'SALES_MANAGER', 'TEAM_LEADER'] },
  { href: '/leave', module: 'hr', label: 'nav.time', icon: 'calendar', roles: ['CEO', 'HR', 'GM', 'DIRECTOR', 'SALES_MANAGER', 'TEAM_LEADER'] },
  { href: '/payroll', module: 'hr', label: 'nav.payroll', icon: 'wallet', roles: ['CEO', 'HR', 'FINANCE'] },
  { href: '/hiring', module: 'hr', label: 'nav.hiring', icon: 'users', roles: ['CEO', 'HR', 'GM', 'DIRECTOR', 'SALES_MANAGER', 'TEAM_LEADER'] },
  { href: '/moves', module: 'hr', label: 'nav.moves', icon: 'handshake', roles: ['CEO', 'HR'] },
  { href: '/my-work', module: 'hr', label: 'nav.mine', icon: 'user', roles: ['GM', 'DIRECTOR', 'SALES_MANAGER', 'TEAM_LEADER', 'OPERATIONS', 'SALESMAN', 'FINANCE', 'HR', 'ADMIN'] },
  { href: '/notifications', label: 'nav.alerts', icon: 'bell', roles: ['CEO', 'GM', 'DIRECTOR', 'SALES_MANAGER', 'TEAM_LEADER', 'OPERATIONS', 'SALESMAN', 'FINANCE', 'HR', 'ADMIN'], badge: 'alerts' },
  { href: '/rules', module: 'brokerage', label: 'nav.rules', icon: 'sliders', roles: ['CEO', 'GM'] },
  { href: '/admin', label: 'nav.admin', icon: 'org', roles: ['CEO', 'GM', 'ADMIN'] },
];

/** Live alerts pop up at the bottom of the screen as they arrive, and stay in the Alerts page. */
@Component({
  selector: 'nv-toasts',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink],
  template: `
    @if (live.toasts().length) {
      <div aria-live="polite" class="fixed end-4 bottom-4 z-50 flex w-[360px] max-w-[calc(100vw-2rem)] flex-col gap-2">
        @for (n of live.toasts(); track n.id) {
          @let text = words(n);
          <div role="status" animate.enter="nv-toast-in" animate.leave="nv-toast-out" class="rounded-[14px] border bg-surface p-4 shadow-lg" [class]="n.type === 'CLOCK_EXPIRED' ? 'border-urgent' : 'border-line'">
            <div class="font-semibold" [class.text-urgent]="n.type === 'CLOCK_EXPIRED'">{{ text.title }}</div>
            <div class="text-[13px] text-ink-muted">{{ text.body }}</div>
            <div class="mt-2 flex gap-3 text-[13px] font-semibold">
              @if (n.leadId && s.leadLink(n.leadId); as link) {
                <a [routerLink]="link" class="text-action">{{ manager() ? i.t('common.seeHistory') : i.t('common.open') }}</a>
              } @else if (!n.leadId && linkOf(s, n); as link) {
                <a [routerLink]="link" class="text-action" (click)="live.dismiss(n.id)">{{ i.t('common.open') }}</a>
              }
              <button type="button" class="cursor-pointer border-0 bg-transparent p-0 font-semibold text-ink-muted" (click)="live.dismiss(n.id)">{{ i.t('common.close') }}</button>
            </div>
          </div>
        }
      </div>
    }
  `,
})
export class Toasts {
  protected readonly i = inject(I18n);
  protected readonly live = inject(Live);
  protected readonly s = inject(Session);
  protected readonly manager = computed(() => this.s.has('CEO', 'GM', 'DIRECTOR', 'SALES_MANAGER', 'TEAM_LEADER'));
  protected readonly linkOf = notificationLink;
  protected words = (n: Parameters<typeof notificationText>[1]) => notificationText(this.i, n, this.s.me()?.id);
}

@Component({
  selector: 'nv-shell',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgTemplateOutlet, RouterLink, RouterLinkActive, RouterOutlet, CdkMenu, CdkMenuItem, CdkMenuTrigger, CdkTrapFocus, CheckInBar, FinanceMenu, Icon, Logo, Select, Toasts, UrgentAlerts, NotificationsMenu, FlashHost],
  host: { '(document:keydown.escape)': 'closeDrawer()' },
  template: `
    <!-- Logo, company and the main menu: the side menu on a laptop, the drawer on a phone. -->
    <ng-template #brand>
      <div class="px-2">
        <div class="flex items-center gap-2">
          <nv-logo />
          <span class="text-xl font-bold">{{ i.t('app.name') }}</span>
        </div>
        @if ((companies.data()?.length ?? 0) > 1) {
          <nv-select
            class="mt-2"
            [compact]="true"
            [ariaLabel]="i.t('common.company')"
            [value]="s.me()?.activeCompanyId ?? ''"
            [options]="companyOptions()"
            (valueChange)="switchCompany($event)"
          />
        } @else {
          <div class="mt-1 text-xs leading-4 text-ink-muted">{{ s.companyName() }}</div>
        }
      </div>
    </ng-template>
    <ng-template #navList>
      <nav aria-label="Main" class="flex flex-col gap-1">
        @for (n of items(); track n.href) {
          @if (n.href === '/accounting') {
            <nv-finance-menu />
          } @else {
            <a
              [routerLink]="n.href"
              routerLinkActive="bg-action-soft font-semibold text-action! hover:bg-action-soft!"
              ariaCurrentWhenActive="page"
              class="flex min-h-11 items-center gap-3 rounded-lg px-3 font-medium text-ink-muted no-underline transition-colors duration-150 hover:bg-sunken hover:text-ink"
            >
              <nv-icon [name]="n.icon" [size]="20" />
              {{ i.t(n.label) }}
              @if (badge(n); as b) {
                <span class="ms-auto rounded-full px-2 text-xs font-semibold" [class]="n.badge === 'callbacks' || n.badge === 'meetings' ? 'bg-clock-soft text-clock-ink' : 'bg-urgent text-urgent-ink'">{{ b }}</span>
              }
            </a>
          }
        }
      </nav>
    </ng-template>

    <div class="flex min-h-dvh items-stretch">
      <aside class="sticky top-0 flex h-dvh w-[248px] shrink-0 flex-col gap-6 self-start overflow-y-auto border-e border-line bg-surface px-3 py-5 max-lg:hidden">
        <ng-container [ngTemplateOutlet]="brand" />
        <ng-container [ngTemplateOutlet]="navList" />
      </aside>
      <div class="flex min-w-0 flex-1 flex-col">
        <!-- Phones and portrait tablets: one bar with the menu button, the page, alerts and the account menu. -->
        <header class="sticky top-0 z-30 flex h-14 items-center gap-1 border-b border-line bg-surface px-2 lg:hidden">
          <button
            #menuButton
            type="button"
            class="relative grid h-11 w-11 cursor-pointer place-items-center rounded-lg border-0 bg-transparent text-ink hover:bg-sunken"
            [attr.aria-label]="i.t('menu.main') + (attention() ? ', ' + i.t('menu.attention') : '')"
            [attr.aria-expanded]="drawer()"
            aria-controls="nv-drawer"
            (click)="openDrawer()"
          >
            <nv-icon name="menu" />
            @if (attention()) {
              <span class="absolute end-2 top-2 h-2.5 w-2.5 rounded-full bg-urgent ring-2 ring-surface" aria-hidden="true"></span>
            }
          </button>
          <span class="min-w-0 flex-1 truncate text-[17px] font-semibold">{{ title() }}</span>
          <ng-container [ngTemplateOutlet]="bell" />
          <button
            type="button"
            [cdkMenuTriggerFor]="userMenu"
            [cdkMenuPosition]="menuPositions"
            [attr.aria-label]="i.t('menu.open', { name: s.me()?.name ?? '' })"
            class="grid h-11 w-11 cursor-pointer place-items-center rounded-lg border-0 bg-transparent hover:bg-sunken"
          >
            <span aria-hidden="true" class="grid h-9 w-9 place-items-center rounded-full bg-action-soft text-[13px] font-semibold text-action">{{ initials() }}</span>
          </button>
        </header>

        <div class="flex flex-wrap items-center justify-end gap-2 px-8 pt-5 max-lg:hidden">
          <button
            type="button"
            (click)="toggleLocale()"
            [attr.aria-label]="i.locale === 'en' ? 'Switch to Arabic' : 'التبديل إلى الإنجليزية'"
            class="h-10 cursor-pointer rounded-lg border border-line-strong bg-surface px-3 text-ink"
          >
            {{ i.locale === 'en' ? i.t('common.arabic') : i.t('common.english') }}
          </button>
          <button
            type="button"
            [attr.aria-label]="dark() ? i.t('common.lightMode') : i.t('common.darkMode')"
            class="grid h-10 w-10 cursor-pointer place-items-center rounded-lg border border-line-strong bg-surface text-ink"
            (click)="toggleTheme()"
          >
            <nv-icon [name]="dark() ? 'sun' : 'moon'" />
          </button>
          <ng-container [ngTemplateOutlet]="bell" />
          <button
            type="button"
            [cdkMenuTriggerFor]="userMenu"
            [cdkMenuPosition]="menuPositions"
            [attr.aria-label]="i.t('menu.open', { name: s.me()?.name ?? '' })"
            class="ms-2 flex cursor-pointer items-center gap-2 rounded-lg border-0 bg-transparent px-2 py-1 text-start text-ink hover:bg-sunken aria-expanded:bg-sunken"
          >
            <span aria-hidden="true" class="grid h-9 w-9 place-items-center rounded-full bg-action-soft text-[13px] font-semibold text-action">{{ initials() }}</span>
            <span class="leading-tight">
              <span class="block font-semibold">{{ s.me()?.name }}</span>
              <span class="block text-xs text-ink-muted">{{ roleLine() }}</span>
            </span>
            <nv-icon name="chevron" class="text-ink-muted" />
          </button>
        </div>
        <ng-template #bell>
          <nv-notifications-menu />
        </ng-template>
        <ng-template #userMenu>
          <div cdkMenu class="nv-menu flex w-60 flex-col rounded-[12px] border border-line bg-surface p-1.5 shadow-lg">
            <div class="border-b border-line px-3 pt-1.5 pb-2.5">
              <div class="truncate text-sm font-semibold">{{ s.me()?.name }}</div>
              <div class="truncate text-xs text-ink-muted" dir="ltr">{{ s.me()?.email }}</div>
            </div>
            <a cdkMenuItem routerLink="/profile" class="menu-item mt-1"><nv-icon name="user" />{{ i.t('menu.profile') }}</a>
            <a cdkMenuItem routerLink="/profile/password" class="menu-item"><nv-icon name="key" />{{ i.t('menu.password') }}</a>
            <button cdkMenuItem type="button" class="menu-item" role="menuitemcheckbox" [attr.aria-checked]="sound.on()" (cdkMenuItemTriggered)="sound.toggle()"><nv-icon name="bell" />{{ sound.on() ? i.t('menu.soundOn') : i.t('menu.soundOff') }}</button>
            <div class="my-1 border-t border-line" role="separator"></div>
            <button cdkMenuItem type="button" class="menu-item text-urgent!" (cdkMenuItemTriggered)="signOut()"><nv-icon name="logout" />{{ i.t('common.signOut') }}</button>
          </div>
        </ng-template>
        <main class="flex min-w-0 flex-col gap-6 px-8 pt-4 pb-10 max-lg:px-4">
          @if (checksIn()) {
            <nv-check-in-bar />
          }
          <router-outlet />
        </main>
        <nv-toasts />
        <nv-urgent />
        <nv-flash />
      </div>
    </div>

    @if (drawer()) {
      <div class="nv-drawer-backdrop fixed inset-0 z-40 bg-black/45 lg:hidden" aria-hidden="true" (click)="closeDrawer()"></div>
      <aside
        id="nv-drawer"
        role="dialog"
        aria-modal="true"
        [attr.aria-label]="i.t('menu.main')"
        cdkTrapFocus
        [cdkTrapFocusAutoCapture]="true"
        class="nv-drawer fixed inset-y-0 start-0 z-50 flex w-[min(290px,85vw)] flex-col gap-5 overflow-y-auto bg-surface px-3 pt-4 pb-6 shadow-xl lg:hidden"
        (touchstart)="swipeFrom($event)"
        (touchend)="swipeTo($event)"
      >
        <div class="flex items-start justify-between">
          <ng-container [ngTemplateOutlet]="brand" />
          <button type="button" class="grid h-11 w-11 shrink-0 cursor-pointer place-items-center rounded-lg border-0 bg-transparent text-ink hover:bg-sunken" [attr.aria-label]="i.t('common.close')" (click)="closeDrawer()">
            <nv-icon name="x" />
          </button>
        </div>
        <ng-container [ngTemplateOutlet]="navList" />
        <div class="flex flex-col gap-1 border-t border-line pt-3">
          <a routerLink="/profile" class="flex min-h-11 items-center gap-3 rounded-lg px-3 font-medium text-ink-muted no-underline hover:bg-sunken hover:text-ink"><nv-icon name="user" />{{ i.t('menu.profile') }}</a>
          <button type="button" class="drawer-item" (click)="toggleLocale()"><nv-icon name="globe" />{{ i.locale === 'en' ? i.t('common.arabic') : i.t('common.english') }}</button>
          <button type="button" class="drawer-item" (click)="toggleTheme()"><nv-icon [name]="dark() ? 'sun' : 'moon'" />{{ dark() ? i.t('common.lightMode') : i.t('common.darkMode') }}</button>
          <button type="button" class="drawer-item text-urgent!" (click)="signOut()"><nv-icon name="logout" />{{ i.t('common.signOut') }}</button>
        </div>
      </aside>
    }
  `,
})
export class Shell implements OnInit, OnDestroy {
  protected readonly i = inject(I18n);
  protected readonly s = inject(Session);
  private readonly live = inject(Live);
  protected readonly sound = inject(AlertSound);
  private readonly confirm = inject(Confirm);
  private readonly store = inject(NotificationsStore);
  protected readonly counts = query(() => (this.s.has('SALESMAN') ? ['counts'] : null), () => api.leads.counts());
  protected readonly companies = query(() => ['companies'], () => api.org.companies());
  protected readonly companyOptions = computed<SelectOption[]>(() =>
    (this.companies.data() ?? []).map((c) => ({ value: c.id, label: c.name, group: c.sectorName ?? undefined })),
  );
  protected readonly items = computed(() =>
    NAV.filter((n) => n.roles.some((r) => this.s.roles().has(r)) && (!n.module || this.s.modules().has(n.module))),
  );
  protected readonly unread = this.store.unread;
  protected readonly needsAction = computed(() => this.counts.data()?.needsAction ?? 0);
  /** The dot on the menu button: something urgent is waiting inside. */
  protected readonly attention = computed(() => this.unread() > 0 || this.needsAction() > 0);

  private readonly router = inject(Router);
  private readonly url = toSignal(this.router.events.pipe(filter((e) => e instanceof NavigationEnd), map(() => this.router.url)), {
    initialValue: this.router.url,
  });
  /** The page name in the phone's top bar: the menu item this page belongs to. */
  protected readonly title = computed(() => {
    const path = this.url().split(/[?#]/)[0];
    const finance = financeTitle(path);
    if (finance) return this.i.t(finance);
    const hit = NAV.find((n) => path === n.href || path.startsWith(n.href + '/'));
    if (hit) return this.i.t(hit.label);
    if (path.startsWith('/profile') || path.startsWith('/people')) return this.i.t('menu.profile');
    return this.i.t('app.name');
  });

  protected readonly drawer = signal(false);
  private readonly menuButton = viewChild<ElementRef<HTMLButtonElement>>('menuButton');
  private swipeX: number | null = null;

  constructor() {
    // The page behind the open drawer doesn't scroll.
    effect(() => document.body.classList.toggle('overflow-hidden', this.drawer()));
    // Picking an item closes it, and so does widening the window past the phone layout.
    this.router.events.pipe(filter((e) => e instanceof NavigationEnd), takeUntilDestroyed()).subscribe(() => this.closeDrawer(false));
    const wide = window.matchMedia('(min-width: 1024px)');
    const onWide = () => wide.matches && this.closeDrawer(false);
    wide.addEventListener('change', onWide);
    inject(DestroyRef).onDestroy(() => wide.removeEventListener('change', onWide));
  }

  protected openDrawer() {
    this.drawer.set(true);
  }
  protected closeDrawer(refocus = true) {
    if (!this.drawer()) return;
    this.drawer.set(false);
    if (refocus) this.menuButton()?.nativeElement.focus();
  }
  protected swipeFrom(e: TouchEvent) {
    this.swipeX = e.touches[0]?.clientX ?? null;
  }
  /** Swiping the drawer back toward its edge closes it: left in English, right in Arabic. */
  protected swipeTo(e: TouchEvent) {
    const end = e.changedTouches[0]?.clientX;
    if (this.swipeX == null || end == null) return;
    const dx = (end - this.swipeX) * (this.i.dir === 'rtl' ? -1 : 1);
    this.swipeX = null;
    if (dx < -60) this.closeDrawer();
  }
  protected readonly dark = signal(document.documentElement.classList.contains('dark'));
  protected readonly initials = computed(() =>
    (this.s.me()?.name ?? '')
      .split(' ')
      .map((p) => p[0])
      .slice(0, 2)
      .join(''),
  );
  protected readonly roleLine = computed(() => {
    const role = this.i.t(`roles.${this.s.primaryRole()}`);
    const unit = this.s.unitName();
    const extra = unit && this.s.primaryRole() !== 'CEO' && unit !== role && unit !== this.s.companyName() ? `, ${unit}` : '';
    return role + extra;
  });

  ngOnInit() {
    this.live.connect();
  }
  ngOnDestroy() {
    this.live.disconnect();
  }

  /** My work has its own card for today. */
  protected readonly checksIn = computed(() => this.s.modules().has('hr') && !this.s.has('CEO') && !this.url().startsWith('/my-work'));
  protected badge(n: NavItem): number | undefined {
    if (n.badge === 'callbacks') return this.counts.data()?.callbacks || undefined;
    if (n.badge === 'meetings') return this.counts.data()?.meetings || undefined;
    if (n.badge === 'alerts') return this.unread() || undefined;
    if (n.badge === 'myLeads') return this.needsAction() || undefined;
    return undefined;
  }
  protected toggleLocale() {
    void switchLocale(this.i.locale === 'en' ? 'ar' : 'en');
  }
  protected toggleTheme() {
    const next = this.dark() ? 'light' : 'dark';
    this.dark.set(next === 'dark');
    void switchTheme(next);
  }
  protected async switchCompany(id: string) {
    if (!id || id === this.s.me()?.activeCompanyId) return;
    await api.auth.switchCompany(id);
    window.location.href = '/';
  }
  protected readonly menuPositions: ConnectedPosition[] = [
    { originX: 'end', originY: 'bottom', overlayX: 'end', overlayY: 'top', offsetY: 6 },
    { originX: 'end', originY: 'top', overlayX: 'end', overlayY: 'bottom', offsetY: -6 },
  ];

  protected async signOut() {
    const ok = await this.confirm.ask({ title: this.i.t('menu.signOutTitle'), body: this.i.t('menu.signOutBody'), confirm: this.i.t('common.signOut') });
    if (!ok) return;
    await api.auth.logout().catch(() => undefined);
    window.location.href = '/login';
  }
}

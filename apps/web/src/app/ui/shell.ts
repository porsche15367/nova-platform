import { ChangeDetectionStrategy, Component, computed, inject, OnDestroy, OnInit, signal } from '@angular/core';
import { CdkMenu, CdkMenuItem, CdkMenuTrigger } from '@angular/cdk/menu';
import type { ConnectedPosition } from '@angular/cdk/overlay';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { api, query } from '../core/api';
import { I18n } from '../core/i18n';
import { AlertSound, Live, notificationText } from '../core/live';
import { UrgentAlerts } from './urgent';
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
  badge?: 'callbacks' | 'alerts';
  /** Shown only when the active company runs this module. */
  module?: 'brokerage';
}

const NAV: NavItem[] = [
  { href: '/group', label: 'nav.group', icon: 'globe', roles: ['CEO'] },
  { href: '/insights', module: 'brokerage', label: 'nav.insights', icon: 'chart', roles: ['CEO', 'GM', 'DIRECTOR'] },
  { href: '/unit', module: 'brokerage', label: 'nav.unit', icon: 'chart', roles: ['SALES_MANAGER'] },
  { href: '/team', module: 'brokerage', label: 'nav.team', icon: 'chart', roles: ['TEAM_LEADER'] },
  { href: '/intake', module: 'brokerage', label: 'nav.intake', icon: 'inbox', roles: ['CEO', 'OPERATIONS', 'GM', 'ADMIN'] },
  { href: '/leads', module: 'brokerage', label: 'nav.myLeads', icon: 'users', roles: ['SALESMAN'] },
  { href: '/callbacks', module: 'brokerage', label: 'nav.callbacks', icon: 'calendar', roles: ['SALESMAN'], badge: 'callbacks' },
  { href: '/my-deals', module: 'brokerage', label: 'nav.myDeals', icon: 'building', roles: ['SALESMAN'] },
  { href: '/performance', module: 'brokerage', label: 'nav.myPerformance', icon: 'chart', roles: ['SALESMAN'] },
  { href: '/all-leads', module: 'brokerage', label: 'nav.allLeads', icon: 'list', roles: ['CEO', 'GM', 'DIRECTOR', 'SALES_MANAGER', 'TEAM_LEADER', 'OPERATIONS', 'ADMIN'] },
  { href: '/inventory', module: 'brokerage', label: 'nav.inventory', icon: 'home', roles: ['CEO', 'GM', 'DIRECTOR', 'SALES_MANAGER', 'TEAM_LEADER', 'OPERATIONS', 'SALESMAN', 'ADMIN'] },
  { href: '/deals', module: 'brokerage', label: 'nav.deals', icon: 'wallet', roles: ['CEO', 'GM', 'DIRECTOR', 'SALES_MANAGER', 'TEAM_LEADER', 'FINANCE'] },
  { href: '/alerts', label: 'nav.alerts', icon: 'bell', roles: ['CEO', 'GM', 'DIRECTOR', 'SALES_MANAGER', 'TEAM_LEADER', 'OPERATIONS', 'SALESMAN', 'FINANCE', 'ADMIN'], badge: 'alerts' },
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
  protected words = (n: Parameters<typeof notificationText>[1]) => notificationText(this.i, n);
}

@Component({
  selector: 'nv-shell',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, RouterLinkActive, RouterOutlet, CdkMenu, CdkMenuItem, CdkMenuTrigger, Icon, Logo, Select, Toasts, UrgentAlerts],
  template: `
    <div class="flex min-h-screen flex-wrap items-stretch">
      <aside class="flex max-w-[248px] md:sticky md:top-0 md:h-screen md:self-start md:overflow-y-auto flex-[1_1_220px] flex-col gap-6 border-e border-line bg-surface px-3 py-5 max-md:max-w-none max-md:flex-[1_1_100%] max-md:border-e-0 max-md:border-b max-md:py-3">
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
        <nav aria-label="Main" class="flex flex-col gap-1 max-md:flex-row max-md:flex-wrap">
          @for (n of items(); track n.href) {
            <a
              [routerLink]="n.href"
              routerLinkActive="bg-action-soft font-semibold text-action! hover:bg-action-soft!"
              ariaCurrentWhenActive="page"
              class="flex h-10 items-center gap-3 rounded-lg px-3 font-medium text-ink-muted no-underline transition-colors duration-150 hover:bg-sunken hover:text-ink"
            >
              <nv-icon [name]="n.icon" />
              {{ i.t(n.label) }}
              @if (badge(n); as b) {
                <span class="ms-auto rounded-full px-2 text-xs font-semibold" [class]="n.badge === 'alerts' ? 'bg-urgent text-urgent-ink' : 'bg-clock-soft text-clock-ink'">{{ b }}</span>
              }
            </a>
          }
        </nav>
      </aside>
      <div class="flex min-w-0 flex-[999_1_560px] flex-col">
        <div class="flex flex-wrap items-center justify-end gap-2 px-8 pt-5 max-sm:px-4">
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
          <a
            routerLink="/alerts"
            [attr.aria-label]="i.t('common.notifications') + ', ' + i.t('common.unread', { n: unread() })"
            class="relative grid h-10 w-10 place-items-center rounded-lg border border-line-strong bg-surface text-ink"
          >
            <nv-icon name="bell" />
            @if (unread()) {
              <span class="absolute -end-1.5 -top-1.5 min-w-5 rounded-full bg-urgent px-1 text-center text-xs leading-5 font-semibold text-urgent-ink">{{ unread() }}</span>
            }
          </a>
          <button
            type="button"
            [cdkMenuTriggerFor]="userMenu"
            [cdkMenuPosition]="menuPositions"
            [attr.aria-label]="i.t('menu.open', { name: s.me()?.name ?? '' })"
            class="ms-2 flex cursor-pointer items-center gap-2 rounded-lg border-0 bg-transparent px-2 py-1 text-start text-ink hover:bg-sunken aria-expanded:bg-sunken"
          >
            <span aria-hidden="true" class="grid h-9 w-9 place-items-center rounded-full bg-action-soft text-[13px] font-semibold text-action">{{ initials() }}</span>
            <span class="leading-tight max-sm:hidden">
              <span class="block font-semibold">{{ s.me()?.name }}</span>
              <span class="block text-xs text-ink-muted">{{ roleLine() }}</span>
            </span>
            <nv-icon name="chevron" class="text-ink-muted" />
          </button>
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
        </div>
        <main class="flex min-w-0 flex-col gap-6 px-8 pt-4 pb-10 max-sm:px-4">
          <router-outlet />
        </main>
        <nv-toasts />
        <nv-urgent />
      </div>
    </div>
  `,
})
export class Shell implements OnInit, OnDestroy {
  protected readonly i = inject(I18n);
  protected readonly s = inject(Session);
  private readonly live = inject(Live);
  protected readonly sound = inject(AlertSound);
  private readonly confirm = inject(Confirm);
  protected readonly notes = query(() => ['notifications', 'count'], () => api.notifications.list({ limit: 1 }), { refreshMs: 60_000 });
  protected readonly counts = query(() => (this.s.has('SALESMAN') ? ['counts'] : null), () => api.leads.counts());
  protected readonly companies = query(() => ['companies'], () => api.org.companies());
  protected readonly companyOptions = computed<SelectOption[]>(() =>
    (this.companies.data() ?? []).map((c) => ({ value: c.id, label: c.name, group: c.sectorName ?? undefined })),
  );
  protected readonly items = computed(() =>
    NAV.filter((n) => n.roles.some((r) => this.s.roles().has(r)) && (!n.module || this.s.modules().has(n.module))),
  );
  protected readonly unread = computed(() => this.notes.data()?.unread ?? 0);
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

  protected badge(n: NavItem): number | undefined {
    if (n.badge === 'callbacks') return this.counts.data()?.callbacks || undefined;
    if (n.badge === 'alerts') return this.unread() || undefined;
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

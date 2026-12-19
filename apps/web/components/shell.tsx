'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { Role } from '@nova/shared';
import { api, useApi } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { useSession } from '@/lib/session';
import { switchLocale, switchTheme } from '@/lib/prefs';
import { Icon, Logo } from './icons';
import { Toasts } from './toasts';
import { cx } from './ui';

interface NavItem {
  href: string;
  label: string;
  icon: () => React.ReactNode;
  roles: Array<Role | 'CEO'>;
  badge?: 'callbacks' | 'alerts';
}

const NAV: NavItem[] = [
  { href: '/group', label: 'nav.group', icon: Icon.globe, roles: ['CEO'] },
  { href: '/insights', label: 'nav.insights', icon: Icon.chart, roles: ['CEO', 'GM', 'DIRECTOR'] },
  { href: '/unit', label: 'nav.unit', icon: Icon.chart, roles: ['SALES_MANAGER'] },
  { href: '/team', label: 'nav.team', icon: Icon.chart, roles: ['TEAM_LEADER'] },
  { href: '/intake', label: 'nav.intake', icon: Icon.inbox, roles: ['OPERATIONS', 'GM', 'ADMIN'] },
  { href: '/leads', label: 'nav.myLeads', icon: Icon.users, roles: ['SALESMAN'] },
  { href: '/callbacks', label: 'nav.callbacks', icon: Icon.calendar, roles: ['SALESMAN'], badge: 'callbacks' },
  { href: '/my-deals', label: 'nav.myDeals', icon: Icon.building, roles: ['SALESMAN'] },
  { href: '/performance', label: 'nav.myPerformance', icon: Icon.chart, roles: ['SALESMAN'] },
  { href: '/all-leads', label: 'nav.allLeads', icon: Icon.list, roles: ['CEO', 'GM', 'DIRECTOR', 'SALES_MANAGER', 'TEAM_LEADER', 'OPERATIONS', 'ADMIN'] },
  { href: '/deals', label: 'nav.deals', icon: Icon.wallet, roles: ['CEO', 'GM', 'DIRECTOR', 'SALES_MANAGER', 'TEAM_LEADER', 'FINANCE'] },
  { href: '/alerts', label: 'nav.alerts', icon: Icon.bell, roles: ['CEO', 'GM', 'DIRECTOR', 'SALES_MANAGER', 'TEAM_LEADER', 'OPERATIONS', 'SALESMAN', 'FINANCE', 'ADMIN'], badge: 'alerts' },
  { href: '/rules', label: 'nav.rules', icon: Icon.sliders, roles: ['CEO', 'GM'] },
];

export function Shell({ children, theme }: { children: React.ReactNode; theme: 'light' | 'dark' }) {
  const { t, locale } = useT();
  const s = useSession();
  const path = usePathname();
  const { data: notes } = useApi(['notifications', 'count'], () => api.notifications.list({ limit: 1 }), { refreshInterval: 60_000 });
  const { data: counts } = useApi(s.has('SALESMAN') ? ['counts'] : null, () => api.leads.counts());
  const { data: companies } = useApi(['companies'], () => api.org.companies());
  const items = NAV.filter((n) => n.roles.some((r) => s.roles.has(r)));
  const roleLabel = t(`roles.${s.primaryRole}`);
  const initials = s.me.name.split(' ').map((p) => p[0]).slice(0, 2).join('');

  return (
    <div className="flex min-h-screen flex-wrap items-stretch">
      <aside className="flex max-w-[248px] flex-[1_1_220px] flex-col gap-6 border-e border-line bg-surface px-3 py-5 max-md:max-w-none max-md:flex-[1_1_100%] max-md:border-e-0 max-md:border-b max-md:py-3">
        <div className="px-2">
          <div className="flex items-center gap-2">
            <Logo />
            <span className="text-xl font-bold">{t('app.name')}</span>
          </div>
          {companies && companies.length > 1 ? (
            <select
              aria-label={t('common.company')}
              className="mt-1 w-full rounded border-0 bg-transparent p-0 text-xs text-ink-muted"
              value={s.me.activeCompanyId ?? ''}
              onChange={async (e) => {
                await api.auth.switchCompany(e.target.value);
                window.location.href = '/';
              }}
            >
              {companies.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          ) : (
            <div className="mt-1 text-xs leading-4 text-ink-muted">{s.companyName}</div>
          )}
        </div>
        <nav aria-label="Main" className="flex flex-col gap-1 max-md:flex-row max-md:flex-wrap">
          {items.map((n) => {
            const active = path === n.href || (n.href !== '/' && path.startsWith(n.href + '/'));
            const badge = n.badge === 'callbacks' ? counts?.callbacks : n.badge === 'alerts' ? notes?.unread : undefined;
            return (
              <Link
                key={n.href}
                href={n.href}
                aria-current={active ? 'page' : undefined}
                className={cx(
                  'flex h-10 items-center gap-3 rounded-lg px-3 font-medium no-underline',
                  active ? 'bg-action-soft font-semibold text-action' : 'text-ink-muted hover:bg-sunken hover:text-ink',
                )}
              >
                <n.icon />
                {t(n.label)}
                {!!badge && (
                  <span
                    className={cx(
                      'ms-auto rounded-full px-2 text-xs font-semibold',
                      n.badge === 'alerts' ? 'bg-urgent text-urgent-ink' : 'bg-clock-soft text-clock-ink',
                    )}
                  >
                    {badge}
                  </span>
                )}
              </Link>
            );
          })}
        </nav>
      </aside>
      <div className="flex min-w-0 flex-[999_1_560px] flex-col">
        <div className="flex flex-wrap items-center justify-end gap-2 px-8 pt-5 max-sm:px-4">
          <button
            onClick={() => switchLocale(locale === 'en' ? 'ar' : 'en')}
            aria-label={locale === 'en' ? 'Switch to Arabic' : 'التبديل إلى الإنجليزية'}
            className="h-10 rounded-lg border border-line-strong bg-surface px-3 text-ink"
          >
            {locale === 'en' ? t('common.arabic') : t('common.english')}
          </button>
          <ThemeButton initial={theme} />
          <Link
            href="/alerts"
            aria-label={`${t('common.notifications')}, ${t('common.unread', { n: notes?.unread ?? 0 })}`}
            className="relative grid h-10 w-10 place-items-center rounded-lg border border-line-strong bg-surface text-ink"
          >
            <Icon.bell />
            {!!notes?.unread && (
              <span className="absolute -end-1.5 -top-1.5 min-w-5 rounded-full bg-urgent px-1 text-center text-xs leading-5 font-semibold text-urgent-ink">
                {notes.unread}
              </span>
            )}
          </Link>
          <div className="ms-2 flex items-center gap-2">
            <span aria-hidden="true" className="grid h-9 w-9 place-items-center rounded-full bg-action-soft text-[13px] font-semibold text-action">
              {initials}
            </span>
            <span className="leading-tight">
              <span className="block font-semibold">{s.me.name}</span>
              <span className="block text-xs text-ink-muted">
                {roleLabel}
                {s.unitName && s.primaryRole !== 'CEO' && s.unitName !== roleLabel && s.unitName !== s.companyName ? `, ${s.unitName}` : ''}
              </span>
            </span>
          </div>
          <button
            aria-label={t('common.signOut')}
            title={t('common.signOut')}
            className="grid h-10 w-10 place-items-center rounded-lg text-ink-muted hover:bg-sunken"
            onClick={async () => {
              await api.auth.logout().catch(() => undefined);
              window.location.href = '/login';
            }}
          >
            <Icon.logout />
          </button>
        </div>
        <main className="flex min-w-0 flex-col gap-6 px-8 pt-4 pb-10 max-sm:px-4">{children}</main>
        <Toasts />
      </div>
    </div>
  );
}

function ThemeButton({ initial }: { initial: 'light' | 'dark' }) {
  const { t } = useT();
  const dark = typeof document !== 'undefined' ? document.documentElement.classList.contains('dark') : initial === 'dark';
  return (
    <button
      aria-label={dark ? t('common.lightMode') : t('common.darkMode')}
      className="grid h-10 w-10 place-items-center rounded-lg border border-line-strong bg-surface text-ink"
      onClick={(e) => {
        const next = document.documentElement.classList.contains('dark') ? 'light' : 'dark';
        void switchTheme(next);
        e.currentTarget.setAttribute('aria-label', next === 'dark' ? t('common.lightMode') : t('common.darkMode'));
      }}
    >
      <span className="dark:hidden">
        <Icon.moon />
      </span>
      <span className="hidden dark:inline">
        <Icon.sun />
      </span>
    </button>
  );
}

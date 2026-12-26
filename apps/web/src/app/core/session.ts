import { computed, inject, Injectable, signal } from '@angular/core';
import { CanActivateFn, Router, type UrlTree } from '@angular/router';
import type { Me, Role } from '@nova/shared';
import { api, ApiError } from './api';
import { FINANCE_HOME } from './finance-nav';

export type AnyRole = Role | 'CEO';
const ROLE_ORDER: AnyRole[] = ['CEO', 'GM', 'DIRECTOR', 'SALES_MANAGER', 'TEAM_LEADER', 'OPERATIONS', 'FINANCE', 'HR', 'ADMIN', 'SALESMAN'];

/** Who is signed in, and their roles in the active company. */
@Injectable({ providedIn: 'root' })
export class Session {
  private readonly router = inject(Router);
  readonly me = signal<Me | null>(null);
  readonly unreachable = signal(false);

  private readonly mine = computed(() => {
    const me = this.me();
    return me ? me.memberships.filter((m) => m.companyId === me.activeCompanyId) : [];
  });
  readonly roles = computed(() => {
    const set = new Set<AnyRole>(this.mine().map((m) => m.role));
    const g = this.me()?.groupRole;
    if (g) set.add(g);
    return set;
  });
  readonly primaryRole = computed<AnyRole>(() => ROLE_ORDER.find((r) => this.roles().has(r)) ?? 'SALESMAN');
  readonly companyName = computed(() => this.me()?.activeCompany?.name ?? this.mine()[0]?.companyName ?? '');
  /** Modules the active company runs. A company not on the platform yet has none, so its sales pages stay hidden. */
  readonly modules = computed(() => new Set(this.me()?.activeCompany?.modules ?? []));
  readonly unitName = computed(() => this.mine()[0]?.orgUnitName ?? '');

  /** Where a lead link goes for this user: the lead page for those who can open it, a salesman's own list with that lead open, or nowhere. */
  url(path: string, queryParams: Record<string, string>): UrlTree {
    return this.router.createUrlTree([path], { queryParams });
  }

  leadLink(leadId: string): UrlTree | null {
    if (this.has('CEO', 'GM', 'DIRECTOR', 'SALES_MANAGER', 'TEAM_LEADER', 'OPERATIONS', 'ADMIN')) return this.router.createUrlTree(['/lead', leadId]);
    if (this.has('SALESMAN')) return this.router.createUrlTree(['/leads'], { queryParams: { lead: leadId } });
    return null;
  }

  has(...r: AnyRole[]) {
    const roles = this.roles();
    return r.some((x) => roles.has(x));
  }

  /** Loads the signed-in user. A 401 just means nobody is signed in. */
  async load() {
    try {
      this.me.set(await api.auth.me());
      this.unreachable.set(false);
    } catch (e) {
      this.me.set(null);
      if (!(e instanceof ApiError && e.status === 401)) this.unreachable.set(true);
    }
  }
}

/** Where someone lands: their role's page, or a page every company has when the company doesn't run sales here. */
export function homeOf(s: Session): string {
  const role = s.primaryRole();
  if (role === 'FINANCE' && s.modules().has('finance')) return FINANCE_HOME;
  if (role === 'HR') return s.modules().has('hr') ? '/employees' : '/notifications';
  if (s.modules().has('brokerage')) return homeFor(role);
  if (role === 'CEO') return '/group';
  if (role === 'GM' || role === 'ADMIN') return '/admin';
  return '/notifications';
}

/** Where each role lands after signing in. */
export function homeFor(role: AnyRole): string {
  switch (role) {
    case 'CEO':
      return '/group';
    case 'GM':
    case 'DIRECTOR':
      return '/insights';
    case 'SALES_MANAGER':
      return '/unit';
    case 'TEAM_LEADER':
      return '/team';
    case 'OPERATIONS':
      return '/intake';
    case 'FINANCE':
      return '/deals';
    case 'HR':
      return '/employees';
    default:
      return '/leads';
  }
}

export const signedIn: CanActivateFn = () => {
  const s = inject(Session);
  return s.me() ? true : inject(Router).parseUrl('/login');
};

export const signedOut: CanActivateFn = () => {
  const s = inject(Session);
  const me = s.me();
  return me ? inject(Router).parseUrl(homeOf(s)) : true;
};

/** Route guard for pages only some roles use. The API enforces access either way. */
export function roles(...allowed: AnyRole[]): CanActivateFn {
  return () => {
    const s = inject(Session);
    return s.has(...allowed) ? true : inject(Router).parseUrl(homeOf(s));
  };
}

/**
 * The team and unit dashboards open the viewer's own team or unit unless a link names one (?id=).
 * Someone above that level has none of their own, so they go one level up, where the list links down.
 */
export function ownScopeOr(role: 'TEAM_LEADER' | 'SALES_MANAGER'): CanActivateFn {
  return (route) => {
    const s = inject(Session);
    if (route.queryParamMap.get('id') || s.has(role)) return true;
    const up = role === 'TEAM_LEADER' && s.has('SALES_MANAGER') ? '/unit' : '/insights';
    return inject(Router).parseUrl(up);
  };
}

/** Route guard for pages of a module, e.g. the brokerage sales pages. */
export function needsModule(module: string): CanActivateFn {
  return () => {
    const s = inject(Session);
    return s.modules().has(module) ? true : inject(Router).parseUrl(homeOf(s));
  };
}

export const homeRedirect: CanActivateFn = () => {
  const s = inject(Session);
  return inject(Router).parseUrl(homeOf(s));
};

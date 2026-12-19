import { computed, inject, Injectable, signal } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import type { Me, Role } from '@nova/shared';
import { api, ApiError } from './api';

export type AnyRole = Role | 'CEO';
const ROLE_ORDER: AnyRole[] = ['CEO', 'GM', 'DIRECTOR', 'SALES_MANAGER', 'TEAM_LEADER', 'OPERATIONS', 'FINANCE', 'ADMIN', 'SALESMAN'];

/** Who is signed in, and their roles in the active company. */
@Injectable({ providedIn: 'root' })
export class Session {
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
  readonly companyName = computed(() => this.mine()[0]?.companyName ?? '');
  readonly unitName = computed(() => this.mine()[0]?.orgUnitName ?? '');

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
  return me ? inject(Router).parseUrl(homeFor(s.primaryRole())) : true;
};

/** Route guard for pages only some roles use. The API enforces access either way. */
export function roles(...allowed: AnyRole[]): CanActivateFn {
  return () => {
    const s = inject(Session);
    return s.has(...allowed) ? true : inject(Router).parseUrl(homeFor(s.primaryRole()));
  };
}

export const homeRedirect: CanActivateFn = () => {
  const s = inject(Session);
  return inject(Router).parseUrl(homeFor(s.primaryRole()));
};

import type { Me, Role } from '@nova/shared';
import { useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';
import { api } from './api';
import { usePrefs } from './prefs';

export type AppRole = Role | 'CEO';

export function useMe() {
  return useQuery({ queryKey: ['me'], queryFn: () => api.auth.me(), staleTime: 5 * 60_000 });
}

/** The user's roles in the company they have open. The CEO is CEO everywhere. */
export function rolesOf(me: Me | undefined): AppRole[] {
  if (!me) return [];
  const roles: AppRole[] = me.memberships
    .filter((m) => m.companyId === me.activeCompanyId)
    .map((m) => m.role);
  if (me.groupRole === 'CEO') roles.unshift('CEO');
  return roles;
}

/** Salesmen work their own leads; everyone else sees the leads under them. */
export function isSalesman(roles: AppRole[]) {
  return roles.includes('SALESMAN') && roles.length === 1;
}

/** People who see dashboards (Insights): the CEO, GM, director, sales managers and team leaders. */
export function seesInsights(roles: AppRole[]) {
  return roles.some((r) => ['CEO', 'GM', 'DIRECTOR', 'SALES_MANAGER', 'TEAM_LEADER'].includes(r));
}

/** Booked meetings: a salesman's own, and those below a manager. */
export const seesMeetings = (roles: AppRole[]) => roles.includes('SALESMAN') || seesInsights(roles);

/** What each campaign brought: the CEO, GM and sales directors. */
export const seesCampaigns = (roles: AppRole[]) => roles.some((r) => ['CEO', 'GM', 'DIRECTOR'].includes(r));

/** The user's saved language and theme come from the server, so they match the web app. */
export function useServerPrefs() {
  const me = useMe().data;
  useEffect(() => {
    if (!me) return;
    const p = usePrefs.getState();
    if (me.locale !== p.locale) p.setLocale(me.locale);
    if (me.theme !== p.theme) p.setTheme(me.theme);
  }, [me?.locale, me?.theme]); // eslint-disable-line react-hooks/exhaustive-deps
}

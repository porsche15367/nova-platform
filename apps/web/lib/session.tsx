'use client';
import { createContext, useContext, useEffect, useMemo, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { io, type Socket } from 'socket.io-client';
import { mutate } from 'swr';
import type { Me, NotificationItem, Role } from '@nova/shared';
import { api, ApiError, useApi } from './api';

interface SessionValue {
  me: Me;
  roles: Set<Role | 'CEO'>;
  has: (...r: Array<Role | 'CEO'>) => boolean;
  companyName: string;
  unitName: string;
  primaryRole: Role | 'CEO';
}

const Ctx = createContext<SessionValue | null>(null);

const ROLE_ORDER: Array<Role | 'CEO'> = ['CEO', 'GM', 'DIRECTOR', 'SALES_MANAGER', 'TEAM_LEADER', 'OPERATIONS', 'FINANCE', 'ADMIN', 'SALESMAN'];

export function SessionProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const { data: me, error } = useApi(['me'], () => api.auth.me(), { shouldRetryOnError: false });

  useEffect(() => {
    if (error instanceof ApiError && error.status === 401) router.replace('/login');
  }, [error, router]);

  const value = useMemo<SessionValue | null>(() => {
    if (!me) return null;
    const mine = me.memberships.filter((m) => m.companyId === me.activeCompanyId);
    const roles = new Set<Role | 'CEO'>(mine.map((m) => m.role));
    if (me.groupRole) roles.add(me.groupRole);
    const primaryRole = ROLE_ORDER.find((r) => roles.has(r)) ?? 'SALESMAN';
    return {
      me,
      roles,
      has: (...r) => r.some((x) => roles.has(x)),
      companyName: mine[0]?.companyName ?? '',
      unitName: mine[0]?.orgUnitName ?? '',
      primaryRole,
    };
  }, [me]);

  useLiveNotifications(!!me);

  if (!value) {
    return (
      <div className="grid min-h-screen place-items-center text-ink-muted" role="status">
        {error && !(error instanceof ApiError && error.status === 401) ? 'Could not reach the server.' : '…'}
      </div>
    );
  }
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSession() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useSession outside SessionProvider');
  return v;
}

/** Live alerts over Socket.IO. On each one, refresh the bell and any lead lists on screen. */
function useLiveNotifications(enabled: boolean) {
  const sock = useRef<Socket | null>(null);
  useEffect(() => {
    if (!enabled) return;
    const s = io({ path: '/api/socket.io', addTrailingSlash: false, withCredentials: true });
    sock.current = s;
    s.on('notification', (n: NotificationItem) => {
      void mutate((k) => Array.isArray(k) && ['notifications', 'leads', 'counts', 'lead', 'dashboard', 'perf'].includes(k[0] as string));
      window.dispatchEvent(new CustomEvent('nova:notification', { detail: n }));
    });
    return () => {
      s.disconnect();
    };
  }, [enabled]);
}

/** Where each role lands after signing in. */
export function homeFor(role: Role | 'CEO'): string {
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

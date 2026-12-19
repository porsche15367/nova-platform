import { DestroyRef, effect, inject, Injectable, signal, untracked } from '@angular/core';
import { ApiError, createApiClient } from '@nova/api-client';

/** One client for the whole app. The API is always same-origin at /api (dev proxy, Caddy in production). */
export const api = createApiClient({ baseUrl: '/api' });
export { ApiError };

export function errorMessage(e: unknown): string {
  if (e instanceof ApiError) return e.message;
  return e instanceof Error ? e.message : String(e);
}

type Key = readonly unknown[];

/** Live queries on screen, so a change anywhere can refresh the lists that show it. */
@Injectable({ providedIn: 'root' })
export class QueryRegistry {
  private live = new Set<Query<unknown>>();
  add(q: Query<unknown>) {
    this.live.add(q);
  }
  remove(q: Query<unknown>) {
    this.live.delete(q);
  }
  /** Refetch every query on screen whose key starts with one of these names. */
  invalidate(...names: string[]) {
    for (const q of this.live) if (names.includes(String(q.key()?.[0]))) void q.reload();
  }
}

export interface Query<T> {
  readonly data: () => T | undefined;
  readonly error: () => unknown;
  readonly loading: () => boolean;
  readonly key: () => Key | null;
  reload(): Promise<void>;
  set(value: T): void;
}

/**
 * Fetch data for a component, like SWR: re-runs when the key's signals change, refreshes on
 * window focus and on demand, and keeps the last data while it reloads. Call in an injection context.
 * key returns null to wait.
 */
export function query<T>(key: () => Key | null, fetcher: (key: Key) => Promise<T>, opts: { refreshMs?: number } = {}): Query<T> {
  const registry = inject(QueryRegistry);
  const data = signal<T | undefined>(undefined);
  const error = signal<unknown>(null);
  const loading = signal(false);
  const current = signal<Key | null>(null);
  let run = 0;

  async function load(k: Key | null) {
    if (!k) return;
    const mine = ++run;
    loading.set(true);
    try {
      const v = await fetcher(k);
      if (mine === run) {
        data.set(v);
        error.set(null);
      }
    } catch (e) {
      if (mine === run) error.set(e);
    } finally {
      if (mine === run) loading.set(false);
    }
  }

  const q: Query<T> = {
    data: data.asReadonly(),
    error: error.asReadonly(),
    loading: loading.asReadonly(),
    key: current.asReadonly(),
    reload: () => load(untracked(current)),
    set: (v) => data.set(v),
  };

  effect(() => {
    const k = key();
    const prev = untracked(current);
    if (JSON.stringify(k) === JSON.stringify(prev) && untracked(data) !== undefined) return;
    current.set(k);
    untracked(() => void load(k));
  });

  registry.add(q as Query<unknown>);
  const onFocus = () => void q.reload();
  window.addEventListener('focus', onFocus);
  const timer = opts.refreshMs ? setInterval(() => void q.reload(), opts.refreshMs) : null;
  inject(DestroyRef).onDestroy(() => {
    registry.remove(q as Query<unknown>);
    window.removeEventListener('focus', onFocus);
    if (timer) clearInterval(timer);
  });
  return q;
}

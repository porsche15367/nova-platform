import { DestroyRef, effect, inject, Injectable, signal, untracked } from '@angular/core';
import { ApiError, createApiClient } from '@nova/api-client';
import type { Page } from '@nova/shared';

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

export interface PagedQuery<T> extends Query<T[]> {
  /** More rows on the server after the ones shown. */
  readonly hasMore: () => boolean;
  /** A "Load more" fetch is running (the first page uses loading). */
  readonly loadingMore: () => boolean;
  loadMore(): Promise<void>;
}

/**
 * A server-paged list: the first page loads like query(); loadMore() appends the next page, deduped by id.
 * A key change starts again from the first page. reload() (focus, refresh, a change elsewhere) refetches as many
 * rows as are on screen, so the list doesn't shrink under the person's scroll, then dedupes.
 */
export function pagedQuery<T>(
  key: () => Key | null,
  fetcher: (key: Key, cursor: string | undefined) => Promise<Page<T>>,
  opts: { refreshMs?: number; idOf?: (row: T) => string } = {},
): PagedQuery<T> {
  const idOf = opts.idOf ?? ((r: T) => (r as { id: string }).id);
  const registry = inject(QueryRegistry);
  const data = signal<T[] | undefined>(undefined);
  const error = signal<unknown>(null);
  const loading = signal(false);
  const loadingMore = signal(false);
  const next = signal<string | null>(null);
  const current = signal<Key | null>(null);
  let run = 0;

  const dedupe = (rows: T[]) => {
    const seen = new Set<string>();
    return rows.filter((r) => (seen.has(idOf(r)) ? false : (seen.add(idOf(r)), true)));
  };

  /** Load the first page, then follow cursors until `want` rows are in (capped, so a refresh stays cheap). */
  async function load(k: Key | null, want = 0) {
    if (!k) return;
    const mine = ++run;
    loading.set(true);
    try {
      let rows: T[] = [];
      let cursor: string | undefined;
      let more: string | null = null;
      for (let n = 0; n < 10; n++) {
        const p = await fetcher(k, cursor);
        if (mine !== run) return;
        rows = rows.concat(p.items);
        more = p.nextCursor;
        if (!more || rows.length >= want) break;
        cursor = more;
      }
      data.set(dedupe(rows));
      next.set(more);
      error.set(null);
    } catch (e) {
      if (mine === run) error.set(e);
    } finally {
      if (mine === run) loading.set(false);
    }
  }

  async function loadMore() {
    const k = untracked(current);
    const cursor = untracked(next);
    if (!k || !cursor || untracked(loadingMore)) return;
    const mine = run;
    loadingMore.set(true);
    try {
      const p = await fetcher(k, cursor);
      if (mine !== run) return;
      data.set(dedupe([...(untracked(data) ?? []), ...p.items]));
      next.set(p.nextCursor);
    } catch (e) {
      if (mine === run) error.set(e);
    } finally {
      loadingMore.set(false);
    }
  }

  const q: PagedQuery<T> = {
    data: data.asReadonly(),
    error: error.asReadonly(),
    loading: loading.asReadonly(),
    loadingMore: loadingMore.asReadonly(),
    hasMore: () => next() !== null,
    key: current.asReadonly(),
    reload: () => load(untracked(current), untracked(data)?.length ?? 0),
    set: (v) => data.set(v),
    loadMore,
  };

  effect(() => {
    const k = key();
    const prev = untracked(current);
    if (JSON.stringify(k) === JSON.stringify(prev) && untracked(data) !== undefined) return;
    current.set(k);
    untracked(() => {
      data.set(undefined);
      next.set(null);
      void load(k);
    });
  });

  registry.add(q as unknown as Query<unknown>);
  const onFocus = () => void q.reload();
  window.addEventListener('focus', onFocus);
  const timer = opts.refreshMs ? setInterval(() => void q.reload(), opts.refreshMs) : null;
  inject(DestroyRef).onDestroy(() => {
    registry.remove(q as unknown as Query<unknown>);
    window.removeEventListener('focus', onFocus);
    if (timer) clearInterval(timer);
  });
  return q;
}

/** A signal that follows `src` once it has been still for `ms` (search boxes). Call in an injection context. */
export function debounced<T>(src: () => T, ms = 300) {
  const out = signal(untracked(src));
  effect((onCleanup) => {
    const v = src();
    const t = setTimeout(() => out.set(v), ms);
    onCleanup(() => clearTimeout(t));
  });
  return out.asReadonly();
}

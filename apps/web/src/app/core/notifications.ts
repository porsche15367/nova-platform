import { computed, inject, Injectable, signal } from '@angular/core';
import type { NotificationItem, NotificationState } from '@nova/shared';
import { api, QueryRegistry } from './api';
import { Session } from './session';
import { I18n } from './i18n';
import { Flash } from '../ui/flash';

/**
 * The bell's two counts for the company on screen, kept live without polling.
 * Unseen (the red count on the bell) clears when the bell or the page opens.
 * Unread (tints, dots and the menu item) clears per item, or with Mark all as read.
 * Urgent popups stay driven by read (see Live), so glancing at the bell never silences them.
 */
@Injectable({ providedIn: 'root' })
export class NotificationsStore {
  private readonly s = inject(Session);
  private readonly registry = inject(QueryRegistry);
  private readonly flash = inject(Flash);
  private readonly i = inject(I18n);
  /** The bell was opened while offline: it stays cleared, and the server is told once back online. */
  private seenPending = false;
  readonly unread = signal(0);
  readonly unseen = signal(0);
  /** The latest few, for the bell's panel. Null until first loaded. */
  readonly latest = signal<NotificationItem[] | null>(null);
  readonly badge = computed(() => (this.unseen() > 9 ? '9+' : this.unseen() ? String(this.unseen()) : ''));
  /** Grows by one per arrival, so the open panel can announce it. */
  readonly arrivals = signal(0);
  /** Set when telling the server failed and the counts were put back; the panel and the page show it. */
  readonly failed = signal(false);
  private loads = 0;

  private set(st: NotificationState) {
    this.unread.set(st.unread);
    this.unseen.set(st.unseen);
  }

  /** On sign-in, after the socket reconnects, when the tab is shown again, and after a company switch. */
  async load(limit = 8) {
    const n = ++this.loads;
    if (this.seenPending && navigator.onLine) await this.markSeen();
    try {
      const r = await api.notifications.list({ limit });
      if (n !== this.loads) return;
      this.set(this.seenPending ? { ...r, unseen: 0 } : r);
      this.latest.set(r.items);
    } catch {
      // Keep what we have; the next trigger tries again.
    }
  }

  /** A live notification: count it at once, no request. Another company's doesn't count here. */
  arrived(n: NotificationItem) {
    if (n.companyId && n.companyId !== this.s.me()?.activeCompanyId) return;
    this.unread.update((x) => x + 1);
    this.unseen.update((x) => x + 1);
    this.latest.update((xs) => (xs ? [n, ...xs.filter((x) => x.id !== n.id)].slice(0, 8) : xs));
    this.arrivals.update((x) => x + 1);
  }

  /** Another tab or device changed seen or read: match it. */
  synced(st: NotificationState & { companyId: string }) {
    if (st.companyId !== this.s.me()?.activeCompanyId) return;
    this.set(st);
    this.registry.invalidate('notifications');
  }

  /** The bell or the page opened: the count goes at once, then the server is told. */
  async markSeen() {
    this.failed.set(false);
    const before = this.unseen();
    this.unseen.set(0);
    try {
      this.set(await api.notifications.seen());
      this.seenPending = false;
    } catch {
      if (!navigator.onLine) {
        // Offline: keep it cleared, and tell the server when the connection is back.
        this.seenPending = true;
        return;
      }
      this.unseen.set(before);
      this.failed.set(true);
    }
  }

  /** Opened one, several, or all: tint and counts change at once, and come back if the call fails. */
  async markRead(ids: string[] | 'all') {
    const list = this.latest();
    const unread = this.unread();
    const hit = (n: NotificationItem) => !n.readAt && (ids === 'all' || ids.includes(n.id));
    const changed = ids === 'all' ? unread : (list ?? []).filter(hit).length || ids.length;
    if (!changed) return;
    this.failed.set(false);
    const now = new Date().toISOString();
    this.latest.set(list?.map((n) => (hit(n) ? { ...n, readAt: now } : n)) ?? null);
    this.unread.set(Math.max(0, unread - changed));
    try {
      this.set(await api.notifications.read(ids));
      this.registry.invalidate('notifications');
    } catch {
      this.latest.set(list);
      this.unread.set(unread);
      this.failed.set(true);
      // The panel may already be closed (opening a row goes to its lead), so say it where the person is.
      this.flash.error(this.i.t('notif.failed'));
    }
  }

  clear() {
    this.loads++;
    this.set({ unread: 0, unseen: 0 });
    this.latest.set(null);
  }
}

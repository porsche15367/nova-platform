import { inject, Injectable, signal } from '@angular/core';
import type { NotificationItem } from '@nova/shared';
import { io, type Socket } from 'socket.io-client';
import { api, QueryRegistry } from './api';
import { I18n } from './i18n';
import { NotificationsStore } from './notifications';

/** How far back an unread action alert still pops up when someone opens the app. */
const CATCH_UP_MS = 24 * 60 * 60 * 1000;
/** After Open, the other waiting alerts come back this much later if still unread. */
const LATER_MS = 5 * 60 * 1000;
/** How long an urgent alert waits for a "lead moved" right behind it before it rings. */
const SETTLE_MS = 1500;

/**
 * Live alerts over Socket.IO. Each one refreshes the bell and any lead lists on screen.
 * Ordinary alerts pop a toast. Urgent ones (a lead that needs action, for the people working it) ring and wait in a popup.
 */
@Injectable({ providedIn: 'root' })
export class Live {
  private registry = inject(QueryRegistry);
  private sound = inject(AlertSound);
  private store = inject(NotificationsStore);
  private sock: Socket | null = null;
  readonly toasts = signal<NotificationItem[]>([]);
  /** Urgent alerts not acknowledged yet, newest first. The popup shows these. */
  readonly urgent = signal<NotificationItem[]>([]);

  /** Tells this person's other open tabs which alerts were acknowledged here, so their popups clear too. */
  private channel: BroadcastChannel | null = null;
  /** Put off with Open or Escape: still unread, back with the next alert or after a few minutes. */
  private snoozed: NotificationItem[] = [];
  /** Leads that just moved to someone else, so an urgent alert about them arriving alongside is dropped. */
  private readonly movedAway = new Set<string>();

  connect() {
    if (this.sock) return;
    this.sound.arm();
    if ('BroadcastChannel' in window) {
      this.channel = new BroadcastChannel('nv-alerts');
      this.channel.onmessage = (e: MessageEvent<{ read?: string[] }>) => {
        const gone = new Set(e.data?.read ?? []);
        if (!gone.size) return;
        this.urgent.update((xs) => xs.filter((x) => !gone.has(x.id)));
        this.snoozed = this.snoozed.filter((x) => !gone.has(x.id));
        this.registry.invalidate('notifications');
      };
    }
    this.sock = io({ path: '/api/socket.io', addTrailingSlash: false, withCredentials: true });
    // The bell's counts: loaded once here, then kept up by events. No polling.
    void this.store.load();
    this.sock.io.on('reconnect', () => void this.store.load());
    document.addEventListener('visibilitychange', this.onVisible);
    window.addEventListener('online', this.onOnline);
    this.sock.on('notifications:state', (st: { companyId: string; unread: number; unseen: number }) => this.store.synced(st));
    this.sock.on('notification', (n: NotificationItem) => {
      this.store.arrived(n);
      this.registry.invalidate('notifications', 'leads', 'counts', 'lead', 'dashboard', 'perf', 'deals');
      // The lead went to someone else: its waiting alerts are no longer this person's to act on.
      if (n.type === 'LEAD_MOVED' && n.leadId) this.dropLead(n.leadId);
      if (n.urgent) {
        // Wait a moment: when the clock runs out and the lead auto-switches at once, the "moved" alert follows
        // right behind, and the old holder shouldn't hear a chime for a lead that is already gone.
        setTimeout(() => {
          if (n.leadId && this.movedAway.has(n.leadId)) return void this.acknowledge([n.id]);
          this.addUrgent([n, ...this.snoozed]);
          this.snoozed = [];
          this.sound.ring();
        }, SETTLE_MS);
        return;
      }
      this.toasts.update((xs) => [n, ...xs].slice(0, 4));
      setTimeout(() => this.dismiss(n.id), 12_000);
    });
    void this.catchUp();
  }

  /** Urgent alerts that arrived while the app was closed still pop up, once, until acknowledged. */
  private async catchUp() {
    try {
      const { items } = await api.notifications.list({ unread: true, urgent: true, limit: 50 });
      const since = Date.now() - CATCH_UP_MS;
      const missed = items.filter((n) => n.urgent && Date.parse(n.createdAt) >= since);
      if (missed.length) {
        this.addUrgent(missed);
        this.sound.ring();
      }
    } catch {
      // The bell still has them; nothing to pop.
    }
  }

  private addUrgent(ns: NotificationItem[]) {
    this.urgent.update((xs) => {
      const seen = new Set(xs.map((x) => x.id));
      return [...ns.filter((n) => !seen.has(n.id)), ...xs];
    });
  }

  /** Take a lead's alerts off the popup and mark them read, e.g. once it has moved to someone else. */
  private dropLead(leadId: string) {
    this.movedAway.add(leadId);
    setTimeout(() => this.movedAway.delete(leadId), SETTLE_MS * 4);
    void this.acknowledge(this.urgent().filter((x) => x.leadId === leadId).map((x) => x.id));
  }

  /** Off the popup for now, still unread: back with the next alert, or after a few minutes, unless read in the meantime. */
  later(ids: string[]) {
    if (!ids.length) return;
    const gone = new Set(ids);
    this.snoozed = [...this.snoozed, ...this.urgent().filter((x) => gone.has(x.id))];
    this.urgent.update((xs) => xs.filter((x) => !gone.has(x.id)));
    clearTimeout(this.laterTimer);
    this.laterTimer = setTimeout(() => {
      this.snoozed = [];
      if (this.sock) void this.catchUp();
    }, LATER_MS);
  }
  private laterTimer?: ReturnType<typeof setTimeout>;

  /** Seen in the popup: take them off it and mark them read, so they don't pop again. */
  async acknowledge(ids: string[]) {
    if (!ids.length) return;
    const gone = new Set(ids);
    this.urgent.update((xs) => xs.filter((x) => !gone.has(x.id)));
    this.snoozed = this.snoozed.filter((x) => !gone.has(x.id));
    this.channel?.postMessage({ read: ids });
    try {
      await api.notifications.read(ids);
    } finally {
      this.registry.invalidate('notifications');
    }
  }

  dismiss(id: string) {
    this.toasts.update((xs) => xs.filter((x) => x.id !== id));
  }

  private readonly onOnline = () => void this.store.load();
  private readonly onVisible = () => {
    if (document.visibilityState === 'visible') void this.store.load();
  };

  disconnect() {
    document.removeEventListener('visibilitychange', this.onVisible);
    window.removeEventListener('online', this.onOnline);
    this.store.clear();
    this.sock?.disconnect();
    this.sock = null;
    this.channel?.close();
    this.channel = null;
    this.snoozed = [];
    clearTimeout(this.laterTimer);
    this.urgent.set([]);
  }
}

const SOUND_KEY = 'nv-alert-sound';
const RING_LOCK = 'nv-alert-ring';
const RING_HOLD_MS = 2000;

/**
 * A short two-note chime, played twice, made with Web Audio so there is no sound file to load.
 * Browsers only allow sound after the page has been clicked or typed in, so the first gesture unlocks it.
 */
@Injectable({ providedIn: 'root' })
export class AlertSound {
  private ctx: AudioContext | null = null;
  private armed = false;
  readonly on = signal(localStorage.getItem(SOUND_KEY) !== 'off');

  toggle() {
    const next = !this.on();
    this.on.set(next);
    localStorage.setItem(SOUND_KEY, next ? 'on' : 'off');
    if (next) this.ring();
  }

  /** Get the audio ready on the first click or key, so later alerts can ring. */
  arm() {
    if (this.armed) return;
    this.armed = true;
    const unlock = () => {
      this.context()?.resume().catch(() => undefined);
      document.removeEventListener('pointerdown', unlock, true);
      document.removeEventListener('keydown', unlock, true);
    };
    document.addEventListener('pointerdown', unlock, true);
    document.addEventListener('keydown', unlock, true);
  }

  ring() {
    if (!this.on()) return;
    // Several open tabs get the same alert: only the tab that takes the lock plays it, and holds it while it rings.
    if (navigator.locks) {
      void navigator.locks.request(RING_LOCK, { ifAvailable: true }, async (lock) => {
        if (!lock) return;
        this.play();
        await new Promise((r) => setTimeout(r, RING_HOLD_MS));
      });
      return;
    }
    const last = Number(localStorage.getItem(RING_LOCK) ?? 0);
    if (Date.now() - last < RING_HOLD_MS) return;
    localStorage.setItem(RING_LOCK, String(Date.now()));
    this.play();
  }

  private play() {
    const ctx = this.context();
    if (!ctx) return;
    if (ctx.state === 'suspended') ctx.resume().catch(() => undefined);
    const t = ctx.currentTime + 0.05;
    for (const start of [0, 0.6]) {
      this.tone(ctx, 880, t + start, 0.16);
      this.tone(ctx, 1318.5, t + start + 0.16, 0.3);
    }
  }

  private context(): AudioContext | null {
    if (this.ctx) return this.ctx;
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    this.ctx = new Ctor();
    return this.ctx;
  }

  private tone(ctx: AudioContext, freq: number, at: number, length: number) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(0.35, at + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + length);
    osc.connect(gain).connect(ctx.destination);
    osc.start(at);
    osc.stop(at + length + 0.05);
  }
}

/** Words an alert in the reader's language from its data. Falls back to the stored English text. */
export function notificationText(i: I18n, n: NotificationItem, meId?: string | null): { title: string; body: string } {
  const d = n.data as Record<string, string | number | null | undefined>;
  // The reader is the one holding the lead: "is with you", not their own name.
  const mine = !!meId && d.holderUserId === meId && n.type === 'CLOCK_EXPIRED';
  const pair = i.raw<string[]>(mine ? 'alerts.text.CLOCK_EXPIRED_MINE' : `alerts.text.${n.type}`);
  if (!pair || !d.client) return { title: n.title, body: n.body };
  const vars: Record<string, string | number> = {
    client: String(d.client),
    request: d.propertyType ? i.t(`types.${d.propertyType}`) : i.t('common.request'),
    n: Number(d.minutes ?? 15),
    holder: String(d.holder ?? ''),
    team: d.team ? `, ${d.team}` : '',
    sm: d.salesManager ? i.t('alerts.under', { name: String(d.salesManager) }) : '',
    to: String(d.toName ?? ''),
    kind: d.kind ? i.t(`actions.${d.kind}`) : '',
    by: String(d.by ?? ''),
    code: String(d.code ?? ''),
    reason: String(d.reason ?? '').replace(/[.。!?؟]+$/u, ''),
  };
  const fill = (s: string) => s.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? ''));
  // An alert saved without the person's name reads "Unit A-12 released", never "released by" with nothing after it.
  const title = !vars.by && pair[0].includes('{by}') ? (i.raw<string>(`alerts.textNoBy.${n.type}`) ?? pair[0]) : pair[0];
  return { title: fill(title), body: fill(pair[1]) };
}

import { inject, Injectable, signal } from '@angular/core';
import type { NotificationItem } from '@nova/shared';
import { io, type Socket } from 'socket.io-client';
import { api, QueryRegistry } from './api';
import { I18n } from './i18n';

/** How far back an unread action alert still pops up when someone opens the app. */
const CATCH_UP_MS = 24 * 60 * 60 * 1000;

/**
 * Live alerts over Socket.IO. Each one refreshes the bell and any lead lists on screen.
 * Ordinary alerts pop a toast. Urgent ones (a lead that needs action, for the people working it) ring and wait in a popup.
 */
@Injectable({ providedIn: 'root' })
export class Live {
  private registry = inject(QueryRegistry);
  private sound = inject(AlertSound);
  private sock: Socket | null = null;
  readonly toasts = signal<NotificationItem[]>([]);
  /** Urgent alerts not acknowledged yet, newest first. The popup shows these. */
  readonly urgent = signal<NotificationItem[]>([]);

  connect() {
    if (this.sock) return;
    this.sound.arm();
    this.sock = io({ path: '/api/socket.io', addTrailingSlash: false, withCredentials: true });
    this.sock.on('notification', (n: NotificationItem) => {
      this.registry.invalidate('notifications', 'leads', 'counts', 'lead', 'dashboard', 'perf');
      if (n.urgent) {
        this.addUrgent([n]);
        this.sound.ring();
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
      const { items } = await api.notifications.list({ unread: true, limit: 50 });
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

  /** Seen in the popup: take them off it and mark them read, so they don't pop again. */
  async acknowledge(ids: string[]) {
    if (!ids.length) return;
    const gone = new Set(ids);
    this.urgent.update((xs) => xs.filter((x) => !gone.has(x.id)));
    try {
      await api.notifications.read(ids);
    } finally {
      this.registry.invalidate('notifications');
    }
  }

  dismiss(id: string) {
    this.toasts.update((xs) => xs.filter((x) => x.id !== id));
  }

  disconnect() {
    this.sock?.disconnect();
    this.sock = null;
    this.urgent.set([]);
  }
}

const SOUND_KEY = 'nv-alert-sound';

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
export function notificationText(i: I18n, n: NotificationItem): { title: string; body: string } {
  const pair = i.raw<string[]>(`alerts.text.${n.type}`);
  const d = n.data as Record<string, string | number | null | undefined>;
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
  };
  const fill = (s: string) => s.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? ''));
  return { title: fill(pair[0]), body: fill(pair[1]) };
}

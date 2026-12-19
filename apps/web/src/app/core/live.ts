import { inject, Injectable, signal } from '@angular/core';
import type { NotificationItem } from '@nova/shared';
import { io, type Socket } from 'socket.io-client';
import { QueryRegistry } from './api';
import { I18n } from './i18n';

/** Live alerts over Socket.IO. Each one refreshes the bell and any lead lists on screen, and pops a toast. */
@Injectable({ providedIn: 'root' })
export class Live {
  private registry = inject(QueryRegistry);
  private sock: Socket | null = null;
  readonly toasts = signal<NotificationItem[]>([]);

  connect() {
    if (this.sock) return;
    this.sock = io({ path: '/api/socket.io', addTrailingSlash: false, withCredentials: true });
    this.sock.on('notification', (n: NotificationItem) => {
      this.registry.invalidate('notifications', 'leads', 'counts', 'lead', 'dashboard', 'perf');
      this.toasts.update((xs) => [n, ...xs].slice(0, 4));
      setTimeout(() => this.dismiss(n.id), 12_000);
    });
  }

  dismiss(id: string) {
    this.toasts.update((xs) => xs.filter((x) => x.id !== id));
  }

  disconnect() {
    this.sock?.disconnect();
    this.sock = null;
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

import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, eq, gt, inArray, isNull, sql } from 'drizzle-orm';
import { alertText, wordsFor, type Locale, type NotificationItem } from '@nova/shared';
import { DB } from '../common/tokens';
import type { Db } from '../database/db';
import { notifications, pushDevices, sessions, users } from '../database/schema';
import { env } from '../config/env';
import { reportError } from '../errors/error-tracking';

const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';
/** Expo takes up to 100 messages per request. */
const BATCH = 100;

type Row = typeof notifications.$inferSelect;

export interface PushMessage {
  to: string;
  title: string;
  body: string;
  data: Record<string, unknown>;
  sound?: 'default';
  priority: 'high' | 'normal';
  channelId: string;
  badge?: number;
}

/** Sends alerts to people's phones through Expo's push service, in each person's language. */
@Injectable()
export class PushService {
  private readonly log = new Logger(PushService.name);
  /** Replaced in tests. */
  transport: (messages: PushMessage[]) => Promise<Array<{ status: string; details?: { error?: string } }>> = (m) =>
    this.post(m);

  constructor(@Inject(DB) private readonly db: Db) {}

  /** The phone that signed in now belongs to this person; a token moves with whoever signed in last. */
  async register(userId: string, sessionId: string, token: string, platform: 'ios' | 'android') {
    await this.db
      .insert(pushDevices)
      .values({ userId, sessionId, token, platform })
      .onConflictDoUpdate({ target: pushDevices.token, set: { userId, sessionId, platform, lastSeenAt: sql`now()` } });
  }

  /** Signing out on a phone stops its pushes. Only the owner can remove their own token. */
  async unregister(userId: string, token: string) {
    await this.db.delete(pushDevices).where(and(eq(pushDevices.token, token), eq(pushDevices.userId, userId)));
  }

  /** Never throws: a push that fails must not break the action that created the alert. */
  async deliver(rows: Row[]): Promise<void> {
    if (!env().PUSH_ENABLED || !rows.length) return;
    try {
      const userIds = [...new Set(rows.map((r) => r.userId))];
      const devices = await this.db
        .select({ userId: pushDevices.userId, token: pushDevices.token, locale: users.locale })
        .from(pushDevices)
        .innerJoin(users, eq(users.id, pushDevices.userId))
        // Only while that sign-in is still valid and the person still active: client names never reach a
        // phone that was signed out, reset or turned off.
        .innerJoin(sessions, eq(sessions.id, pushDevices.sessionId))
        .where(and(inArray(pushDevices.userId, userIds), gt(sessions.expiresAt, sql`now()`), eq(users.isActive, true)));
      if (!devices.length) return;
      const unread = await this.unreadCounts(userIds);
      const messages: PushMessage[] = [];
      for (const r of rows) {
        for (const d of devices.filter((x) => x.userId === r.userId)) {
          const words = alertText(wordsFor((d.locale === 'ar' ? 'ar' : 'en') as Locale), { ...r, type: r.type as NotificationItem['type'] }, r.userId);
          messages.push({
            to: d.token,
            title: words.title,
            body: words.body,
            data: { notificationId: r.id, leadId: r.leadId, dealId: r.data['dealId'] ?? null, companyId: r.companyId, type: r.type, myWork: r.data['myWork'] ?? null, leave: r.data['leave'] ?? null },
            sound: r.urgent ? 'default' : undefined,
            priority: r.urgent ? 'high' : 'normal',
            channelId: r.urgent ? 'urgent' : 'default',
            badge: unread.get(r.userId),
          });
        }
      }
      for (let i = 0; i < messages.length; i += BATCH) {
        const chunk = messages.slice(i, i + BATCH);
        try {
          const tickets = await this.transport(chunk);
          // A phone that uninstalled the app or turned notifications off for good: forget its token.
          const gone = chunk.filter((_, k) => tickets[k]?.details?.error === 'DeviceNotRegistered').map((m) => m.to);
          if (gone.length) await this.db.delete(pushDevices).where(inArray(pushDevices.token, gone));
        } catch (e) {
          // One failed batch never stops the rest.
          this.log.warn(`Push batch failed: ${(e as Error).message}`);
          reportError(e, { job: 'push' });
        }
      }
    } catch (e) {
      this.log.warn(`Push failed: ${(e as Error).message}`);
      reportError(e, { job: 'push' });
    }
  }

  /** The app icon's badge: unread alerts across all of a person's companies. */
  private async unreadCounts(userIds: string[]) {
    const rows = await this.db
      .select({ userId: notifications.userId, n: sql<number>`count(*)::int` })
      .from(notifications)
      .where(and(inArray(notifications.userId, userIds), isNull(notifications.readAt)))
      .groupBy(notifications.userId);
    return new Map(rows.map((r) => [r.userId, r.n]));
  }

  private async post(messages: PushMessage[]) {
    const token = env().EXPO_ACCESS_TOKEN;
    const res = await fetch(EXPO_PUSH_URL, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(messages),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`Expo push HTTP ${res.status}`);
    const json = (await res.json()) as { data?: Array<{ status: string; details?: { error?: string } }> };
    return json.data ?? [];
  }
}

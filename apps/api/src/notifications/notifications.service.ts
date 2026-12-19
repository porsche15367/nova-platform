import { Inject, Injectable, OnModuleDestroy } from '@nestjs/common';
import { Emitter } from '@socket.io/redis-emitter';
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { NotificationItem } from '@nova/shared';
import { DB } from '../common/tokens';
import type { Db, DbOrTx } from '../database/db';
import { notifications } from '../database/schema';
import { createRedis } from '../redis/redis.module';

export interface NewNotification {
  companyId: string;
  type: NotificationItem['type'];
  title: string;
  body: string;
  leadId?: string | null;
  data?: Record<string, unknown>;
}

/**
 * Stores one row per recipient and pushes it live to their open screens.
 * The push goes through Redis, so the worker process can notify users connected to the API.
 */
@Injectable()
export class NotificationsService implements OnModuleDestroy {
  private readonly pub = createRedis();
  private readonly emitter = new Emitter(this.pub);

  constructor(@Inject(DB) private readonly db: Db) {}

  async onModuleDestroy() {
    await this.pub.quit().catch(() => undefined);
  }

  async send(userIds: string[], n: NewNotification, db: DbOrTx = this.db) {
    const unique = [...new Set(userIds.filter(Boolean))];
    if (!unique.length) return [];
    const rows = await db
      .insert(notifications)
      .values(
        unique.map((userId) => ({
          userId,
          companyId: n.companyId,
          type: n.type,
          title: n.title,
          body: n.body,
          leadId: n.leadId ?? null,
          data: n.data ?? {},
        })),
      )
      .returning();
    for (const r of rows) this.emitter.to(`user:${r.userId}`).emit('notification', toItem(r));
    return rows;
  }

  async list(userId: string, companyId: string, opts: { unreadOnly?: boolean; limit?: number }) {
    const rows = await this.db
      .select()
      .from(notifications)
      .where(
        and(
          eq(notifications.userId, userId),
          eq(notifications.companyId, companyId),
          opts.unreadOnly ? isNull(notifications.readAt) : undefined,
        ),
      )
      .orderBy(desc(notifications.createdAt))
      .limit(Math.min(opts.limit ?? 50, 200));
    const [{ unread }] = await this.db
      .select({ unread: sql<number>`count(*)::int` })
      .from(notifications)
      .where(and(eq(notifications.userId, userId), eq(notifications.companyId, companyId), isNull(notifications.readAt)));
    return { items: rows.map(toItem), unread };
  }

  async markRead(userId: string, ids: string[] | 'all') {
    const where =
      ids === 'all'
        ? and(eq(notifications.userId, userId), isNull(notifications.readAt))
        : and(eq(notifications.userId, userId), inArray(notifications.id, ids));
    await this.db.update(notifications).set({ readAt: new Date() }).where(where);
  }
}

function toItem(r: typeof notifications.$inferSelect): NotificationItem {
  return {
    id: r.id,
    type: r.type as NotificationItem['type'],
    title: r.title,
    body: r.body,
    leadId: r.leadId,
    data: r.data,
    readAt: r.readAt?.toISOString() ?? null,
    createdAt: r.createdAt.toISOString(),
  };
}

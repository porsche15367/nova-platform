import { Inject, Injectable, OnModuleDestroy } from '@nestjs/common';
import { Emitter } from '@socket.io/redis-emitter';
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { NotificationItem } from '@nova/shared';
import { DB } from '../common/tokens';
import type { Db, DbOrTx } from '../database/db';
import { leads, memberships, notifications } from '../database/schema';
import { createRedis } from '../redis/redis.module';

/** Alerts that need someone to act on a lead now. These ring and pop up for the people working the lead. */
export const ACTION_TYPES: ReadonlySet<NotificationItem['type']> = new Set([
  'LEAD_ASSIGNED',
  'CLOCK_EXPIRED',
  'CALLBACK_DUE',
  'CALLBACK_MISSED',
  'AUTO_SWITCH_FAILED',
]);
/** Who gets the sound and popup. The GM and everyone else still get the normal alert. */
export const URGENT_ROLES = ['SALESMAN', 'TEAM_LEADER', 'SALES_MANAGER'] as const;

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
    const urgent = ACTION_TYPES.has(n.type) && n.leadId ? await this.urgentFor(unique, n.companyId, n.leadId, db) : new Set<string>();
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
          urgent: urgent.has(userId),
        })),
      )
      .returning();
    for (const r of rows) this.emitter.to(`user:${r.userId}`).emit('notification', toItem(r));
    return rows;
  }

  /**
   * Recipients who work this lead right now: its holder, team leader or sales manager,
   * and a salesman, team leader or sales manager in this company. A GM who also holds a sales role
   * only rings for leads in their own line.
   */
  private async urgentFor(userIds: string[], companyId: string, leadId: string, db: DbOrTx) {
    const [lead] = await db
      .select({ holder: leads.holderUserId, tl: leads.teamLeaderId, sm: leads.salesManagerId })
      .from(leads)
      .where(and(eq(leads.id, leadId), eq(leads.companyId, companyId)));
    if (!lead) return new Set<string>();
    const workers = new Set([lead.holder, lead.tl, lead.sm].filter((x): x is string => !!x));
    const candidates = userIds.filter((u) => workers.has(u));
    if (!candidates.length) return new Set<string>();
    const rows = await db
      .select({ userId: memberships.userId })
      .from(memberships)
      .where(
        and(
          eq(memberships.companyId, companyId),
          inArray(memberships.userId, candidates),
          inArray(memberships.role, [...URGENT_ROLES]),
          eq(memberships.isActive, true),
        ),
      );
    return new Set(rows.map((r) => r.userId));
  }

  async list(userId: string, companyId: string, opts: { unreadOnly?: boolean; urgentOnly?: boolean; limit?: number }) {
    const rows = await this.db
      .select({
        n: notifications,
        // Still urgent only while the reader works the lead; once it has moved on, it's history.
        stillWorks: sql<boolean>`coalesce(${userId}::uuid in (${leads.holderUserId}, ${leads.teamLeaderId}, ${leads.salesManagerId}), false)`,
      })
      .from(notifications)
      .leftJoin(leads, eq(leads.id, notifications.leadId))
      .where(
        and(
          eq(notifications.userId, userId),
          eq(notifications.companyId, companyId),
          opts.unreadOnly ? isNull(notifications.readAt) : undefined,
          opts.urgentOnly ? eq(notifications.urgent, true) : undefined,
        ),
      )
      .orderBy(desc(notifications.createdAt))
      .limit(Math.min(opts.limit ?? 50, 200));
    const [{ unread }] = await this.db
      .select({ unread: sql<number>`count(*)::int` })
      .from(notifications)
      .where(and(eq(notifications.userId, userId), eq(notifications.companyId, companyId), isNull(notifications.readAt)));
    return { items: rows.map((r) => toItem(r.n, r.stillWorks)), unread };
  }

  async markRead(userId: string, ids: string[] | 'all') {
    const where =
      ids === 'all'
        ? and(eq(notifications.userId, userId), isNull(notifications.readAt))
        : and(eq(notifications.userId, userId), inArray(notifications.id, ids));
    await this.db.update(notifications).set({ readAt: new Date() }).where(where);
  }
}

function toItem(r: typeof notifications.$inferSelect, stillWorks = true): NotificationItem {
  return {
    id: r.id,
    type: r.type as NotificationItem['type'],
    title: r.title,
    body: r.body,
    leadId: r.leadId,
    data: r.data,
    urgent: r.urgent && stillWorks,
    readAt: r.readAt?.toISOString() ?? null,
    createdAt: r.createdAt.toISOString(),
  };
}

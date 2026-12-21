import { Inject, Injectable, OnModuleDestroy } from '@nestjs/common';
import { Emitter } from '@socket.io/redis-emitter';
import { and, desc, eq, inArray, isNull, sql, type SQL } from 'drizzle-orm';
import type { LeadStatus, NotificationItem } from '@nova/shared';
import { DB } from '../common/tokens';
import { keyset, type Key } from '../common/page';
import type { Db, DbOrTx } from '../database/db';
import { leads, memberships, notifications, notificationSeen } from '../database/schema';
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
const NOTIF_KEYS: Key[] = [
  { col: notifications.createdAt, dir: 'desc', cast: 'timestamptz' },
  { col: notifications.id, dir: 'desc', cast: 'uuid' },
];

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
    for (const r of rows) this.emitter.to(`user:${r.userId}`).emit('notification', { ...toItem(r), companyId: r.companyId });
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

  /** Newest first, one page at a time; the counts come with every page. */
  async list(
    userId: string,
    companyId: string,
    opts: { unreadOnly?: boolean; urgentOnly?: boolean; type?: string; limit?: number; cursor?: string; leadScope?: SQL },
  ) {
    const ks = keyset(NOTIF_KEYS, opts, { u: userId, c: companyId, unread: opts.unreadOnly, urgent: opts.urgentOnly, type: opts.type });
    const rows = await this.db
      .select({
        ...ks.select,
        n: notifications,
        // Still urgent only while the reader works the lead; once it has moved on, it's history.
        stillWorks: sql<boolean>`coalesce(${userId}::uuid in (${leads.holderUserId}, ${leads.teamLeaderId}, ${leads.salesManagerId}), false)`,
        // The lead's status now, only while the reader can still see the lead; otherwise the alert stays a snapshot.
        leadStatus: opts.leadScope
          ? sql<LeadStatus | null>`case when ${opts.leadScope} then ${leads.status} end`
          : sql<LeadStatus | null>`null`,
      })
      .from(notifications)
      .leftJoin(leads, eq(leads.id, notifications.leadId))
      .where(
        and(
          eq(notifications.userId, userId),
          eq(notifications.companyId, companyId),
          opts.unreadOnly ? isNull(notifications.readAt) : undefined,
          opts.urgentOnly ? eq(notifications.urgent, true) : undefined,
          opts.type ? eq(notifications.type, opts.type) : undefined,
          ks.where,
        ),
      )
      .orderBy(...ks.orderBy)
      .limit(ks.limit);
    return { ...ks.page(rows, (r) => ({ ...toItem(r.n, r.stillWorks), leadStatus: r.leadStatus })), ...(await this.state(userId, companyId)) };
  }

  /**
   * The two counts, for the active company only. Unread: not opened yet (the menu item, the tints).
   * Unseen: arrived since the bell or the page was last opened (the red count on the bell).
   */
  async state(userId: string, companyId: string): Promise<{ unread: number; unseen: number }> {
    const [r] = await this.db
      .select({
        unread: sql<number>`(count(*) filter (where ${notifications.readAt} is null))::int`,
        unseen: sql<number>`(count(*) filter (where ${notifications.createdAt} > coalesce(${notificationSeen.seenAt}, '-infinity'::timestamptz)))::int`,
      })
      .from(notifications)
      .leftJoin(notificationSeen, and(eq(notificationSeen.userId, notifications.userId), eq(notificationSeen.companyId, notifications.companyId)))
      .where(and(eq(notifications.userId, userId), eq(notifications.companyId, companyId)));
    return { unread: r?.unread ?? 0, unseen: r?.unseen ?? 0 };
  }

  /** Opening the bell or the page: everything up to now counts as seen. One timestamp, not a row per notification. */
  async markSeen(userId: string, companyId: string) {
    // The database clock, the same one that stamps created_at, so arrivals at the same moment count right.
    await this.db
      .insert(notificationSeen)
      .values({ userId, companyId, seenAt: sql`now()` })
      .onConflictDoUpdate({ target: [notificationSeen.userId, notificationSeen.companyId], set: { seenAt: sql`now()` } });
    return this.pushState(userId, companyId);
  }

  async markRead(userId: string, companyId: string, ids: string[] | 'all') {
    const mine = and(eq(notifications.userId, userId), eq(notifications.companyId, companyId), isNull(notifications.readAt));
    await this.db
      .update(notifications)
      .set({ readAt: new Date() })
      .where(ids === 'all' ? mine : and(mine, inArray(notifications.id, ids)));
    return this.pushState(userId, companyId);
  }

  /** Every open tab and device of this person catches up with the new counts. */
  private async pushState(userId: string, companyId: string) {
    const st = await this.state(userId, companyId);
    this.emitter.to(`user:${userId}`).emit('notifications:state', { companyId, ...st });
    return st;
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

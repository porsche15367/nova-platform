import { BadRequestException, ForbiddenException, HttpException, HttpStatus, Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { and, asc, eq, gt, inArray, ne, sql } from 'drizzle-orm';
import type Redis from 'ioredis';
import type { Me } from '@nova/shared';
import { logLoginChange } from '../audit/audit';
import { DB, REDIS } from '../common/tokens';
import type { Db } from '../database/db';
import { companies, memberships, orgUnits, sessions, users } from '../database/schema';
import { env } from '../config/env';
import { LiveSockets } from '../redis/live-sockets';
import { hashPassword, verifyPassword } from './password';
import type { Actor } from './actor';

const MAX_FAILED = 5;
const LOCK_MINUTES = 15;

export function hashToken(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

/** Not expired, and not older than the hard limit however often it is used. */
function stillValid() {
  const oldest = new Date(Date.now() - env().SESSION_MAX_DAYS * 86_400_000);
  return and(gt(sessions.expiresAt, new Date()), gt(sessions.createdAt, oldest));
}

@Injectable()
export class AuthService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(REDIS) private readonly redis: Redis,
    private readonly live: LiveSockets,
  ) {}

  /** Per-IP limit on login attempts, on top of the per-account lock. */
  async checkIpRate(ip: string) {
    const key = `rl:login:${ip}`;
    const n = await this.redis.incr(key);
    if (n === 1) await this.redis.expire(key, 60);
    if (n > 20) throw new ForbiddenException('Too many login attempts. Try again in a minute.');
  }

  async login(email: string, password: string, meta: { ip?: string; userAgent?: string }) {
    const [user] = await this.db
      .select()
      .from(users)
      .where(eq(users.email, email.trim().toLowerCase()));
    if (!user || !user.isActive) throw new UnauthorizedException('Wrong email or password');
    if (user.lockedUntil && user.lockedUntil > new Date()) {
      throw new UnauthorizedException('Account locked for 15 minutes after too many wrong passwords');
    }
    const ok = await verifyPassword(user.passwordHash, password);
    if (!ok) {
      const failed = user.failedLogins + 1;
      await this.db
        .update(users)
        .set({
          failedLogins: failed >= MAX_FAILED ? 0 : failed,
          lockedUntil: failed >= MAX_FAILED ? new Date(Date.now() + LOCK_MINUTES * 60_000) : null,
        })
        .where(eq(users.id, user.id));
      throw new UnauthorizedException('Wrong email or password');
    }
    await this.db
      .update(users)
      .set({ failedLogins: 0, lockedUntil: null, lastLoginAt: new Date() })
      .where(eq(users.id, user.id));

    const ms = await this.db
      .select({ companyId: memberships.companyId })
      .from(memberships)
      .where(and(eq(memberships.userId, user.id), eq(memberships.isActive, true)));
    let activeCompanyId: string | null = ms[0]?.companyId ?? null;
    if (!activeCompanyId && user.groupRole === 'CEO') {
      // Land the CEO in a company that runs on the platform, if there is one.
      const [c] = await this.db
        .select({ id: companies.id })
        .from(companies)
        .orderBy(sql`cardinality(${companies.modules}) = 0`, asc(companies.createdAt))
        .limit(1);
      activeCompanyId = c?.id ?? null;
    }

    const token = randomBytes(32).toString('base64url');
    await this.db.insert(sessions).values({
      tokenHash: hashToken(token),
      userId: user.id,
      activeCompanyId,
      expiresAt: new Date(Date.now() + env().SESSION_DAYS * 86_400_000),
      ip: meta.ip,
      userAgent: meta.userAgent?.slice(0, 300),
    });
    return { token };
  }

  async changePassword(actor: Actor, current: string, next: string) {
    // Same pace as signing in: 5 wrong current passwords and the form rests for 15 minutes.
    const key = `rl:pw:${actor.userId}`;
    const tries = Number((await this.redis.get(key)) ?? 0);
    if (tries >= MAX_FAILED) {
      throw new HttpException(`Too many wrong passwords. Try again in ${LOCK_MINUTES} minutes.`, HttpStatus.TOO_MANY_REQUESTS);
    }
    const [u] = await this.db.select().from(users).where(eq(users.id, actor.userId));
    if (!u || !(await verifyPassword(u.passwordHash, current))) {
      const n = await this.redis.incr(key);
      if (n === 1) await this.redis.expire(key, LOCK_MINUTES * 60);
      throw new BadRequestException('Your current password is not right');
    }
    await this.redis.del(key);
    if (current === next) throw new BadRequestException('Pick a new password that differs from the current one');
    await this.db.transaction(async (tx) => {
      await tx.update(users).set({ passwordHash: await hashPassword(next) }).where(eq(users.id, u.id));
      await tx.delete(sessions).where(and(eq(sessions.userId, u.id), ne(sessions.id, actor.sessionId)));
      await logLoginChange(tx, actor, u.id, 'PASSWORD_CHANGED');
    });
    this.live.dropUser(u.id, actor.sessionId);
  }

  async logout(sessionId: string) {
    await this.db.delete(sessions).where(eq(sessions.id, sessionId));
    this.live.dropSession(sessionId);
  }

  /** Which of these sign-ins still count, by the same rules as resolve(). */
  async liveSessionIds(ids: string[]): Promise<Set<string>> {
    if (!ids.length) return new Set();
    const rows = await this.db
      .select({ id: sessions.id })
      .from(sessions)
      .innerJoin(users, eq(users.id, sessions.userId))
      .where(and(inArray(sessions.id, ids), stillValid(), eq(users.isActive, true)));
    return new Set(rows.map((r) => r.id));
  }

  /** Resolve a session token into an Actor. Returns null if the session is missing or expired. */
  async resolve(token: string): Promise<Actor | null> {
    const [row] = await this.db
      .select({ session: sessions, user: users })
      .from(sessions)
      .innerJoin(users, eq(users.id, sessions.userId))
      .where(and(eq(sessions.tokenHash, hashToken(token)), stillValid()));
    if (!row || !row.user.isActive) return null;

    // Sliding expiry, written at most once an hour.
    if (Date.now() - row.session.lastSeenAt.getTime() > 3_600_000) {
      await this.db
        .update(sessions)
        .set({
          lastSeenAt: new Date(),
          expiresAt: new Date(Date.now() + env().SESSION_DAYS * 86_400_000),
        })
        .where(eq(sessions.id, row.session.id));
    }

    const companyId = row.session.activeCompanyId;
    const ms = companyId
      ? await this.db
          .select({ id: memberships.id, orgUnitId: memberships.orgUnitId, role: memberships.role })
          .from(memberships)
          .where(
            and(
              eq(memberships.userId, row.user.id),
              eq(memberships.companyId, companyId),
              eq(memberships.isActive, true),
            ),
          )
      : [];
    return {
      userId: row.user.id,
      name: row.user.name,
      groupRole: (row.user.groupRole as 'CEO' | null) ?? null,
      sessionId: row.session.id,
      companyId,
      memberships: ms,
    };
  }

  async switchCompany(actor: Actor, companyId: string) {
    if (actor.groupRole !== 'CEO') {
      const [m] = await this.db
        .select({ id: memberships.id })
        .from(memberships)
        .where(
          and(
            eq(memberships.userId, actor.userId),
            eq(memberships.companyId, companyId),
            eq(memberships.isActive, true),
          ),
        );
      if (!m) throw new ForbiddenException('You have no role in that company');
    }
    await this.db.update(sessions).set({ activeCompanyId: companyId }).where(eq(sessions.id, actor.sessionId));
  }

  async me(actor: Actor): Promise<Me> {
    const [u] = await this.db.select().from(users).where(eq(users.id, actor.userId));
    const ms = await this.db
      .select({
        id: memberships.id,
        companyId: memberships.companyId,
        companyName: companies.name,
        orgUnitId: memberships.orgUnitId,
        orgUnitName: orgUnits.name,
        role: memberships.role,
      })
      .from(memberships)
      .innerJoin(companies, eq(companies.id, memberships.companyId))
      .innerJoin(orgUnits, eq(orgUnits.id, memberships.orgUnitId))
      .where(and(eq(memberships.userId, actor.userId), eq(memberships.isActive, true)));
    const [active] = actor.companyId
      ? await this.db
          .select({ id: companies.id, name: companies.name, modules: companies.modules })
          .from(companies)
          .where(eq(companies.id, actor.companyId))
      : [];
    return {
      id: u.id,
      name: u.name,
      email: u.email,
      locale: u.locale as 'en' | 'ar',
      theme: u.theme as Me['theme'],
      groupRole: actor.groupRole,
      activeCompanyId: actor.companyId,
      activeCompany: active ?? null,
      memberships: ms,
    };
  }

  async updatePreferences(actor: Actor, p: { locale?: 'en' | 'ar'; theme?: Me['theme'] }) {
    await this.db.update(users).set(p).where(eq(users.id, actor.userId));
  }
}

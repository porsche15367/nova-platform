import { Inject, Injectable } from '@nestjs/common';
import { and, eq, ilike, inArray, isNull, or } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { AUDIT_GROUPS, type AuditGroup, type AuditItem, type Page } from '@nova/shared';
import type { CompanyActor } from '../auth/decorators';
import { keyset, type Key } from '../common/page';
import { DB } from '../common/tokens';
import type { Db } from '../database/db';
import { auditEvents, users } from '../database/schema';

const KEYS: Key[] = [{ col: auditEvents.id, dir: 'desc', cast: 'bigint' }];

@Injectable()
export class AuditService {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** Newest first. q matches whoever made the change or whoever it was about. */
  async list(a: CompanyActor, f: { group?: AuditGroup; q?: string; limit?: number; cursor?: string }): Promise<Page<AuditItem>> {
    const q = f.q?.trim().replace(/[%_\\]/g, '');
    const k = keyset(KEYS, f, { c: a.companyId, g: f.group, q });
    const subject = alias(users, 'subject');
    const here = eq(auditEvents.companyId, a.companyId);
    const rows = await this.db
      .select({
        id: auditEvents.id,
        type: auditEvents.type,
        actorId: auditEvents.actorId,
        actorName: users.name,
        subjectId: auditEvents.subjectId,
        subjectName: subject.name,
        at: auditEvents.createdAt,
        data: auditEvents.data,
        ...k.select,
      })
      .from(auditEvents)
      .innerJoin(users, eq(users.id, auditEvents.actorId))
      .leftJoin(subject, eq(subject.id, auditEvents.subjectId))
      .where(
        and(
          a.groupRole === 'CEO' ? or(here, isNull(auditEvents.companyId)) : here,
          f.group ? inArray(auditEvents.type, [...AUDIT_GROUPS[f.group]]) : undefined,
          q ? or(ilike(users.name, `%${q}%`), ilike(subject.name, `%${q}%`)) : undefined,
          k.where,
        ),
      )
      .orderBy(...k.orderBy)
      .limit(k.limit);
    return k.page(rows, (r) => ({
      id: String(r.id),
      type: r.type,
      actor: { id: r.actorId, name: r.actorName },
      subject: r.subjectId ? { id: r.subjectId, name: r.subjectName ?? '' } : null,
      at: r.at.toISOString(),
      data: r.data,
    }));
  }
}

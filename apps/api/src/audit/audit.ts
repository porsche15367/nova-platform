import { and, eq } from 'drizzle-orm';
import type { AuditData, AuditType } from '@nova/shared';
import type { Actor } from '../auth/actor';
import type { Tx } from '../database/db';
import { auditEvents, memberships } from '../database/schema';

type Who = Pick<Actor, 'userId' | 'companyId'>;

/**
 * Write an admin change to the record, inside the transaction that makes the change, so neither exists without the
 * other. The record is never edited; a trigger in the database enforces it.
 * A null company means the change belongs to the group, and only the CEO sees it.
 */
export async function logAudit(
  tx: Tx,
  e: { companyId: string | null; actorId: string; subjectId?: string; type: AuditType; data?: AuditData },
) {
  await tx.insert(auditEvents).values({ ...e, data: e.data ?? {} });
}

/**
 * A change to someone's login. One login can work in several companies, so each of them gets the line.
 * Someone placed nowhere is recorded where the actor works, and their own login with the group.
 */
export async function logLoginChange(tx: Tx, actor: Who, subjectId: string, type: AuditType, data?: AuditData) {
  const places = await tx
    .selectDistinct({ id: memberships.companyId })
    .from(memberships)
    .where(and(eq(memberships.userId, subjectId), eq(memberships.isActive, true)));
  const elsewhere = actor.userId === subjectId ? null : actor.companyId;
  for (const companyId of places.length ? places.map((p) => p.id) : [elsewhere]) {
    await logAudit(tx, { companyId, actorId: actor.userId, subjectId, type, data });
  }
}

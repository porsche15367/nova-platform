import { and, asc, eq } from 'drizzle-orm';
import type { Role } from '@nova/shared';
import type { DbOrTx } from '../database/db';
import { memberships, orgUnits } from '../database/schema';
import { awayToday } from '../org/away';
import type { OrgService } from '../org/org.service';

/** Who can answer for the people in their unit, from the closest up. */
const HEADS: Role[] = ['TEAM_LEADER', 'SALES_MANAGER', 'DIRECTOR', 'GM'];

/** Who answers first: the closest head above them in the org chart who is not on leave, or the CEO. */
export async function managerOf(db: DbOrTx, org: OrgService, companyId: string, userId: string | null): Promise<string> {
  const units = new Map((await db.select({ id: orgUnits.id, parentId: orgUnits.parentId }).from(orgUnits).where(eq(orgUnits.companyId, companyId))).map((u) => [u.id, u.parentId]));
  const own = userId
    ? await db.select({ role: memberships.role, unitId: memberships.orgUnitId }).from(memberships).where(and(eq(memberships.companyId, companyId), eq(memberships.userId, userId), eq(memberships.isActive, true))).orderBy(asc(memberships.createdAt))
    : [];
  const heads = (await org.membersByRole(companyId, HEADS, db)).filter((h) => h.userId !== userId);
  const away = await awayToday(db, companyId, heads.map((h) => h.userId));
  const rank = Math.max(-1, ...own.map((m) => HEADS.indexOf(m.role)));
  const above = heads.filter((h) => HEADS.indexOf(h.role) > rank && !away.has(h.userId)).sort((x, y) => HEADS.indexOf(x.role) - HEADS.indexOf(y.role));
  for (let unit: string | null = own[0]?.unitId ?? null; unit; unit = units.get(unit) ?? null) {
    const head = above.find((h) => h.orgUnitId === unit);
    if (head) return head.userId;
  }
  // Whoever heads the whole company answers for everyone, wherever they sit in the chart.
  const top = above.findLast((h) => h.role === 'GM' || h.role === 'DIRECTOR');
  return top?.userId ?? (await org.ceoIds(db))[0];
}

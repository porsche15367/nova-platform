import { and, eq, gte, inArray, lte, notInArray } from 'drizzle-orm';
import { businessDay } from '../common/time';
import type { DbOrTx } from '../database/db';
import { employees, leaveRequests } from '../database/schema';

/** Who of these is on approved leave today, and until when. Nobody in a company without the HR module. */
export async function awayToday(db: DbOrTx, companyId: string, userIds: string[]): Promise<Map<string, string>> {
  if (!userIds.length) return new Map();
  const day = businessDay();
  const rows = await db
    .select({ userId: employees.userId, until: leaveRequests.toDay })
    .from(leaveRequests)
    .innerJoin(employees, eq(employees.id, leaveRequests.employeeId))
    .where(
      and(
        eq(leaveRequests.companyId, companyId),
        eq(leaveRequests.status, 'APPROVED'),
        notInArray(leaveRequests.kind, ['HOURS', 'AWAY']),
        lte(leaveRequests.fromDay, day),
        gte(leaveRequests.toDay, day),
        inArray(employees.userId, userIds),
      ),
    );
  return new Map(rows.map((r) => [r.userId!, r.until]));
}

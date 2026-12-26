import { eq } from 'drizzle-orm';
import type { LeaveKind, LeaveStatus } from '@nova/shared';
import { addDays, businessDay } from '../common/time';
import type { Db } from '../database/db';
import { companies, employees, leaveRequests, users } from '../database/schema';

/** The first day a week or more ahead that falls on this weekday: 0 is Sunday. */
function coming(weekday: number, weeks: number): string {
  let day = addDays(businessDay(), weeks * 7);
  while (new Date(`${day}T00:00:00Z`).getUTCDay() !== weekday) day = addDays(day, 1);
  return day;
}

/** A few requests for time off in the demo company: approved, waiting for a manager, and waiting for HR. Only when it has none. */
export async function seedLeave(db: Db) {
  const [company] = await db.select().from(companies).where(eq(companies.slug, 'nova-marketing'));
  if (!company?.modules.includes('hr')) return { skipped: true as const };
  const [has] = await db.select({ id: leaveRequests.id }).from(leaveRequests).where(eq(leaveRequests.companyId, company.id)).limit(1);
  if (has) return { skipped: true as const };
  const people = new Map(
    (await db.select({ id: employees.id, userId: users.id, email: users.email }).from(employees).innerJoin(users, eq(users.id, employees.userId)).where(eq(employees.companyId, company.id))).map((p) => [p.email.split('@')[0], p]),
  );
  const [leader, hr] = [people.get('mahmoud'), people.get('hr')];
  if (!leader || !hr) return { skipped: true as const };
  const list: Array<{ who: string; kind: LeaveKind; from: string; length: number; days: number; reason: string | null; status: LeaveStatus }> = [
    { who: 'youssef', kind: 'ANNUAL', from: coming(0, 1), length: 3, days: 3, reason: 'Family trip to Alexandria', status: 'APPROVED' },
    { who: 'mona', kind: 'ANNUAL', from: coming(1, 1), length: 2, days: 2, reason: 'My sister’s wedding', status: 'MANAGER' },
    { who: 'rania', kind: 'CASUAL', from: coming(3, 1), length: 1, days: 1, reason: 'Papers at the civil registry', status: 'HR' },
  ];
  const rows = list.flatMap((r) => {
    const p = people.get(r.who);
    if (!p) return [];
    const done = r.status === 'APPROVED';
    return [
      {
        companyId: company.id,
        employeeId: p.id,
        kind: r.kind,
        fromDay: r.from,
        toDay: addDays(r.from, r.length - 1),
        days: r.days,
        pay: 100,
        reason: r.reason,
        status: r.status,
        managerId: leader.userId,
        askedBy: p.userId,
        ...(done ? { decidedBy: hr.userId, decidedAt: new Date() } : {}),
      },
    ];
  });
  if (rows.length) await db.insert(leaveRequests).values(rows);
  return { requests: rows.length };
}

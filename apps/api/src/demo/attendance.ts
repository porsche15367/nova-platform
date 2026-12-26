import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { lateAndEarly } from '@nova/shared';
import { addDays, businessDay } from '../common/time';
import { env } from '../config/env';
import type { Db } from '../database/db';
import { attendanceClosed, attendanceDays, attendanceFixes, attendanceRules, companies, employees, users, workPlaces } from '../database/schema';

const DAYS_BACK = 40;
const HOURS = { dueIn: '09:00', dueOut: '17:00', grace: 15 };
const clock = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

/** An office, working hours and some weeks of attendance for the demo company, until yesterday. Only when it has none. */
export async function seedAttendance(db: Db) {
  const [company] = await db.select().from(companies).where(eq(companies.slug, 'nova-marketing'));
  const [ceo] = await db.select({ id: users.id }).from(users).where(eq(users.email, 'ceo@nova.test'));
  if (!company?.modules.includes('hr') || !ceo) return { skipped: true as const };
  const [has] = await db.select({ id: attendanceRules.id }).from(attendanceRules).where(eq(attendanceRules.companyId, company.id)).limit(1);
  if (has) return { skipped: true as const };
  const people = await db
    .select({ id: employees.id, number: employees.number, userId: employees.userId, email: users.email })
    .from(employees)
    .innerJoin(users, eq(users.id, employees.userId))
    .where(and(eq(employees.companyId, company.id), isNull(employees.leftOn)))
    .orderBy(asc(employees.number));
  const today = businessDay();
  return db.transaction(async (tx) => {
    const since = addDays(today, -DAYS_BACK);
    const [office] = await tx.insert(workPlaces).values({ companyId: company.id, name: 'Nova office, New Cairo', lat: 30.0291, lng: 31.4712, radius: 100 }).returning();
    await tx.insert(attendanceRules).values({ companyId: company.id, workDays: [0, 1, 2, 3, 4], startsAt: HOURS.dueIn, endsAt: HOURS.dueOut, grace: HOURS.grace, since, setBy: ceo.id });
    const lines: Array<typeof attendanceDays.$inferInsert> = [];
    for (let n = 0, day = since; day < today; n++, day = addDays(day, 1)) {
      await tx.insert(attendanceClosed).values({ companyId: company.id, day });
      if (new Date(`${day}T00:00:00Z`).getUTCDay() > 4) continue;
      for (const p of people) {
        // Spread the same way on every run: most are on time, some are late, a few are absent or forget to check out.
        const roll = (p.number * 37 + n * 53 + p.number * n * 11) % 100;
        const base = { companyId: company.id, employeeId: p.id, day, dueIn: HOURS.dueIn, dueOut: HOURS.dueOut };
        if (roll < 4) {
          lines.push({ ...base, status: 'ABSENT' });
          continue;
        }
        const came = clock(8 * 60 + 40 + (roll < 18 ? 40 + roll * 2 : roll % 32));
        const left = roll > 95 ? null : clock(17 * 60 + (roll > 90 ? -25 : roll % 50));
        const at = (t: string) => sql`(${day}::date + ${t}::time) at time zone ${env().BUSINESS_TZ}` as unknown as Date;
        lines.push({ ...base, status: 'PRESENT', checkIn: at(came), inAt: 'OFFICE', placeId: office.id, ...(left ? { checkOut: at(left), outAt: 'OFFICE' as const } : {}), ...lateAndEarly(HOURS, came, left, false) });
      }
    }
    await tx.insert(attendanceDays).values(lines);
    const forgot = lines.findLast((l) => l.status === 'PRESENT' && !l.checkOut && people.find((p) => p.id === l.employeeId)?.email === 'youssef@nova.test') ?? lines.findLast((l) => l.status === 'ABSENT');
    const who = people.find((p) => p.id === forgot?.employeeId);
    if (forgot && who?.userId) await tx.insert(attendanceFixes).values({ companyId: company.id, employeeId: who.id, day: forgot.day, dayStatus: 'PRESENT', checkIn: '09:05', checkOut: '17:10', reason: 'My phone battery died before I left', status: 'PENDING', askedBy: who.userId });
    return { days: lines.length };
  });
}

import { eq } from 'drizzle-orm';
import { monthsAfter } from '@nova/shared';
import { addDays, businessDay } from '../common/time';
import type { Db } from '../database/db';
import { companies, employeeLeavings, employeeLetters, employeeProperty, employees, users } from '../database/schema';

/** A resignation to answer, equipment to confirm and a letter to write in the demo company. Only when it has none. */
export async function seedMoves(db: Db) {
  const [company] = await db.select().from(companies).where(eq(companies.slug, 'nova-marketing'));
  if (!company?.modules.includes('hr')) return { skipped: true as const };
  const [has] = await db.select({ id: employeeProperty.id }).from(employeeProperty).where(eq(employeeProperty.companyId, company.id)).limit(1);
  if (has) return { skipped: true as const };
  const people = new Map(
    (await db.select({ id: employees.id, userId: users.id, email: users.email }).from(employees).innerJoin(users, eq(users.id, employees.userId)).where(eq(employees.companyId, company.id))).map((p) => [p.email.split('@')[0], p]),
  );
  const [youssef, mona, sherif, hr] = ['youssef', 'mona', 'sherif', 'hr'].map((n) => people.get(n));
  if (!youssef || !mona || !sherif || !hr) return { skipped: true as const };
  const today = businessDay();
  const companyId = company.id;
  await db.insert(employeeProperty).values([
    { companyId, employeeId: youssef.id, name: 'Laptop', details: 'Dell 5420, SN 7788', givenOn: today, givenBy: hr.userId },
    { companyId, employeeId: sherif.id, name: 'Phone and SIM', details: '010 0555 0142', givenOn: addDays(today, -120), givenBy: hr.userId, confirmedAt: new Date() },
  ]);
  await db.insert(employeeLetters).values({ companyId, employeeId: mona.id, kind: 'SALARY', language: 'ar', addressedTo: 'البنك التجاري الدولي', askedBy: mona.userId });
  await db.insert(employeeLeavings).values({ companyId, employeeId: sherif.id, kind: 'RESIGNATION', status: 'ASKED', lastDay: monthsAfter(today, 3), reason: 'Moving to another city', askedBy: sherif.userId });
  return { property: 2, letters: 1, resignations: 1 };
}

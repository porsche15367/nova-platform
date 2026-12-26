import { and, asc, eq, isNull, like, sql } from 'drizzle-orm';
import type { Role } from '@nova/shared';
import { hashPassword } from '../auth/password';
import { addDays, businessDay } from '../common/time';
import type { Db } from '../database/db';
import { companies, employeeEvents, employees, employeeSalaries, memberships, orgUnits, users } from '../database/schema';

/** A file for everyone placed in a company with HR who has none, the same as the migration made for people already there. */
export async function ensureEmployeeFiles(db: Db) {
  await db.execute(sql`
    with added as (
      insert into employees (company_id, number, user_id, name, phone)
      select p.company_id, (select coalesce(max(e.number), 0) from employees e where e.company_id = p.company_id) + row_number() over (partition by p.company_id order by u.created_at, u.id), u.id, u.name, u.phone
        from (select distinct m.company_id, m.user_id from memberships m join companies c on c.id = m.company_id where 'hr' = any (c.modules)) p
        join users u on u.id = p.user_id
       where u.group_role is distinct from 'CEO' and not exists (select 1 from employees e where e.company_id = p.company_id and e.user_id = u.id)
      returning id, company_id)
    insert into employee_events (company_id, employee_id, type) select company_id, id, 'FILE_ADDED' from added`);
}

/** Job title, and pay a month in pounds. */
const JOBS: Record<Role, [string, number, number]> = {
  GM: ['General manager', 60_000, 5_000],
  DIRECTOR: ['Sales director', 45_000, 4_000],
  SALES_MANAGER: ['Sales manager', 30_000, 3_000],
  TEAM_LEADER: ['Team leader', 20_000, 2_000],
  SALESMAN: ['Property consultant', 10_000, 1_500],
  OPERATIONS: ['Operations specialist', 14_000, 1_500],
  FINANCE: ['Accountant', 18_000, 1_500],
  ADMIN: ['Office administrator', 12_000, 1_500],
  HR: ['HR specialist', 16_000, 1_500],
};

/** The demo company's HR login, and job, contract and salary on the demo people's files. Only fills files nobody has touched. */
export async function seedHr(db: Db, password: string) {
  const [company] = await db.select().from(companies).where(eq(companies.slug, 'nova-marketing'));
  const [ceo] = await db.select({ id: users.id }).from(users).where(eq(users.email, 'ceo@nova.test'));
  if (!company?.modules.includes('hr') || !ceo) return { skipped: true as const };
  const [has] = await db.select({ id: users.id }).from(users).where(eq(users.email, 'hr@nova.test'));
  if (!has) {
    const [root] = await db.select().from(orgUnits).where(and(eq(orgUnits.companyId, company.id), isNull(orgUnits.parentId)));
    const [dept] = await db.insert(orgUnits).values({ companyId: company.id, parentId: root.id, kind: 'DEPARTMENT', name: 'HR' }).returning();
    const [u] = await db.insert(users).values({ name: 'Yasmin Adel', email: 'hr@nova.test', phone: '+20 100 555 0190', passwordHash: await hashPassword(password) }).returning();
    await db.insert(memberships).values({ userId: u.id, companyId: company.id, orgUnitId: dept.id, role: 'HR' });
  }
  await ensureEmployeeFiles(db);
  const files = await db
    .selectDistinctOn([employees.id], { id: employees.id, number: employees.number, role: memberships.role })
    .from(employees)
    .innerJoin(users, eq(users.id, employees.userId))
    .innerJoin(memberships, and(eq(memberships.userId, users.id), eq(memberships.companyId, employees.companyId), eq(memberships.isActive, true)))
    .where(and(eq(employees.companyId, company.id), like(users.email, '%@nova.test'), isNull(employees.jobTitle), isNull(employees.startDate), isNull(employees.leftOn)))
    .orderBy(asc(employees.id), asc(memberships.createdAt));
  const today = businessDay();
  for (const f of files) {
    const startDate = addDays(today, -200 - f.number * 37);
    const [jobTitle, salary, allowances] = JOBS[f.role];
    // A couple of fixed contracts, one about to end, so the reminders and the list have something to show.
    const fixed = f.number % 6 === 0;
    await db.transaction(async (tx) => {
      await tx.update(employees).set({ jobTitle, startDate, contractKind: fixed ? 'FIXED' : 'PERMANENT', contractEnd: fixed ? addDays(today, 10 + f.number * 5) : null }).where(eq(employees.id, f.id));
      await tx.insert(employeeSalaries).values({ companyId: company.id, employeeId: f.id, salary: salary * 100, allowances: allowances * 100, startsOn: startDate, status: 'APPROVED', askedBy: ceo.id, decidedBy: ceo.id, decidedAt: new Date() });
      await tx.insert(employeeEvents).values({ companyId: company.id, employeeId: f.id, type: 'SALARY_SET', actorId: ceo.id, data: { salary: salary * 100, allowances: allowances * 100, day: startDate } });
    });
  }
  return { hrAdded: !has, files: files.length };
}

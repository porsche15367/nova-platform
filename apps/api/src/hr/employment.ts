import { and, arrayContains, eq, ne, sql } from 'drizzle-orm';
import type { AuditChange, EmployeeEventData } from '@nova/shared';
import type { DbOrTx, Tx } from '../database/db';
import { companies, employeeEvents, employees, memberships, users } from '../database/schema';
import type { Actor } from '../auth/actor';
import { hrRefuse } from './hr.errors';

type NewFile = Omit<typeof employees.$inferInsert, 'number'>;

/** Whether this company keeps employee files, so that nobody works in it without one. */
export async function keepsFiles(db: DbOrTx, companyId: string): Promise<boolean> {
  const [c] = await db
    .select({ id: companies.id })
    .from(companies)
    .where(and(eq(companies.id, companyId), arrayContains(companies.modules, ['hr'])));
  return !!c;
}

/** Adds a file under the company's next number. */
export async function addFile(tx: Tx, file: NewFile, actorId: string) {
  // One at a time in a company, so two people never get the same number.
  await tx.select({ id: companies.id }).from(companies).where(eq(companies.id, file.companyId)).for('update');
  const [{ next }] = await tx
    .select({ next: sql<number>`coalesce(max(${employees.number}), 0)::int + 1` })
    .from(employees)
    .where(eq(employees.companyId, file.companyId));
  const [e] = await tx
    .insert(employees)
    .values({ ...file, number: next })
    .returning();
  await tx.insert(employeeEvents).values({ companyId: file.companyId, employeeId: e.id, type: 'FILE_ADDED', actorId });
  return e;
}

/**
 * Refuses a place in the org chart for anyone who is not an employee of the company. The CEO needs no file, and someone
 * the CEO brings in from another company of the group gets one, for HR to complete.
 */
export async function assertEmployed(tx: Tx, actor: Actor, companyId: string, userId: string) {
  if (!(await keepsFiles(tx, companyId))) return;
  const [u] = await tx.select().from(users).where(eq(users.id, userId));
  if (!u || u.groupRole === 'CEO') return;
  const [e] = await tx
    .select({ leftOn: employees.leftOn })
    .from(employees)
    .where(and(eq(employees.companyId, companyId), eq(employees.userId, userId)))
    .for('update');
  if (e?.leftOn) hrRefuse('HAS_LEFT');
  if (e) return;
  const [elsewhere] = await tx
    .select({ id: memberships.id })
    .from(memberships)
    .where(and(eq(memberships.userId, userId), eq(memberships.isActive, true), ne(memberships.companyId, companyId)))
    .limit(1);
  if (actor.groupRole !== 'CEO' || !elsewhere) hrRefuse('NO_FILE');
  await addFile(tx, { companyId, userId, name: u.name, phone: u.phone }, actor.userId);
}

/** The file a new login is for. Its name and phone become the login's. */
export async function fileForLogin(tx: Tx, companyId: string, employeeId: string | undefined) {
  if (!employeeId) hrRefuse('NO_FILE');
  const [e] = await tx
    .select()
    .from(employees)
    .where(and(eq(employees.id, employeeId), eq(employees.companyId, companyId)))
    .for('update');
  if (!e) hrRefuse('NO_FILE');
  if (e.leftOn) hrRefuse('HAS_LEFT');
  if (e.userId) hrRefuse('HAS_LOGIN');
  return e;
}

export async function linkLogin(tx: Tx, employeeId: string, userId: string) {
  await tx.update(employees).set({ userId }).where(eq(employees.id, employeeId));
}

/** The employee file has the same name and phone as the login, whichever of them was changed. */
export async function renameFiles(tx: Tx, actorId: string, userId: string, changes: AuditChange[]) {
  const shared = changes.filter((c) => c.field === 'name' || c.field === 'phone');
  if (!shared.length) return;
  const files = await tx
    .update(employees)
    .set(Object.fromEntries(shared.map((c) => [c.field, c.to])))
    .where(eq(employees.userId, userId))
    .returning({ id: employees.id, companyId: employees.companyId });
  if (files.length) await tx.insert(employeeEvents).values(files.map((f) => ({ companyId: f.companyId, employeeId: f.id, type: 'FILE_CHANGED' as const, actorId, data: { changes: shared as EmployeeEventData['changes'] } })));
}

/** A login stays off while its owner has left a company they still hold a place in. */
export async function assertMayWork(tx: Tx, userId: string) {
  const [left] = await tx
    .select({ id: employees.id })
    .from(employees)
    .innerJoin(memberships, and(eq(memberships.companyId, employees.companyId), eq(memberships.userId, employees.userId), eq(memberships.isActive, true)))
    .where(and(eq(employees.userId, userId), sql`${employees.leftOn} is not null`))
    .limit(1);
  if (left) hrRefuse('HAS_LEFT');
}

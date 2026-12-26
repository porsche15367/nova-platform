import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, desc, eq, inArray, isNull, or, sql, type SQL } from 'drizzle-orm';
import {
  JOIN_STEPS,
  LEAVE_STEPS,
  LEAVING_AHEAD_DAYS,
  LEAVING_LAW,
  monthsAfter,
  type EmployeeEventData,
  type EmployeeEventType,
  type EmployeeMoves,
  type Joiner,
  type Leaving,
  type LeaveStep,
  type LeaveStepItem,
  type LeavingKind,
  type LetterDetail,
  type LetterInput,
  type LetterItem,
  type Moves,
  type HeldInput,
  type HeldItem,
} from '@nova/shared';
import type { CompanyActor } from '../auth/decorators';
import { addDays, businessDay } from '../common/time';
import { DB } from '../common/tokens';
import type { Db, DbOrTx, Tx } from '../database/db';
import { companies, employeeEvents, employeeLeavings, employeeLetters, employeeProperty, employees, employeeSalaries, memberships, users } from '../database/schema';
import { owedShares } from '../finance/team-payouts.service';
import { GAPS } from './employees.service';
import { hrRefuse } from './hr.errors';
import { unusedDays } from './leave.service';
import { LeavingReminders } from './leaving-reminders.service';

type Employee = typeof employees.$inferSelect;
type Row = typeof employeeLeavings.$inferSelect;
const LIVE = ['ASKED', 'ACCEPTED'] as const;
/** New people stay on the list this long after they start, while something is missing. */
const JOINING_DAYS = 90;
/** And people who left, while something of theirs is open. */
const LEFT_DAYS = 90;

/** People coming and going: resignations, last days, what they hold for the company, and letters from HR. */
@Injectable()
export class LeavingService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly tells: LeavingReminders,
  ) {}

  // ---------- finding ----------

  private async find(db: DbOrTx, companyId: string, id: string): Promise<Employee> {
    const [e] = await db.select().from(employees).where(and(eq(employees.id, id), eq(employees.companyId, companyId)));
    return e ?? this.missing('Employee not found');
  }
  private async self(db: DbOrTx, a: CompanyActor): Promise<Employee> {
    const [e] = await db.select().from(employees).where(and(eq(employees.companyId, a.companyId), eq(employees.userId, a.userId)));
    if (!e) throw new NotFoundException({ code: 'NO_FILE', message: 'You have no employee file in this company' });
    return e;
  }
  /** Someone's file, held until the change is saved. HR never decides on its own. */
  private async other(tx: Tx, a: CompanyActor, id: string): Promise<Employee> {
    await tx.select({ id: employees.id }).from(employees).where(eq(employees.id, id)).for('update');
    const e = await this.find(tx, a.companyId, id);
    if (e.userId === a.userId) hrRefuse('OWN_FILE');
    return e;
  }
  private missing(what: string): never {
    throw new NotFoundException(what);
  }
  private async live(db: DbOrTx, employeeId: string): Promise<Row | null> {
    const [l] = await db.select().from(employeeLeavings).where(and(eq(employeeLeavings.employeeId, employeeId), inArray(employeeLeavings.status, [...LIVE])));
    return l ?? null;
  }
  private async log(tx: Tx, a: CompanyActor, employeeId: string, type: EmployeeEventType, data: EmployeeEventData = {}) {
    await tx.insert(employeeEvents).values({ companyId: a.companyId, employeeId, type, actorId: a.userId, data });
  }

  private item(l: Row, by: string): Leaving {
    const until = l.kind !== 'RESIGNATION' ? null : l.status === 'ASKED' ? l.lastDay : l.status === 'ACCEPTED' && !l.settledRunId ? [addDays(businessDay(l.decidedAt!), LEAVING_LAW.withdrawDays), l.lastDay].sort()[0] : null;
    return {
      id: l.id,
      kind: l.kind,
      status: l.status,
      lastDay: l.lastDay,
      reason: l.reason,
      askedBy: { id: l.askedBy, name: by },
      askedAt: l.createdAt.toISOString(),
      decidedAt: l.decidedAt?.toISOString() ?? null,
      note: l.note,
      withdrawUntil: until && until >= businessDay() ? until : null,
    };
  }

  /** What is still open before someone is really gone. */
  private async steps(e: Employee, l: Row): Promise<LeaveStepItem[]> {
    const { rows } = await this.db.execute(sql`
      select (select count(*) from memberships m join users u on u.id = m.user_id where m.user_id = ${e.userId} and m.company_id = ${e.companyId} and m.is_active and u.is_active)::int as login,
             (select count(*) from employee_property p where p.employee_id = ${e.id} and p.returned_on is null)::int as property,
             (select coalesce(sum(c.left_over), 0) from finance_staff_cash c join finance_payments p on p.id = c.payment_id where c.company_id = ${e.companyId} and lower(trim(p.payee)) in (lower(${e.name}::text), lower(${e.nameAr}::text))) as cash,
             (select coalesce(sum(a.amount - coalesce((select sum(r.amount) from advance_repayments r where r.advance_id = a.id), 0)), 0) from employee_advances a
                join finance_payments p on p.advance_id = a.id and p.status = 'PAID' and finance_payment_live(p.id) where a.employee_id = ${e.id}) as advance,
             (select coalesce(sum(t.amount - t.paid), 0) from (${owedShares(sql`s.company_id = ${e.companyId} and s.user_id = ${e.userId}`)}) t) as commission,
             (select count(*) from interviews i where i.company_id = ${e.companyId} and i.interviewer_id = ${e.userId} and i.cancelled_at is null and i.at > ${new Date().toISOString()}::timestamptz)::int as interviews,
             (select count(*) from employee_letters x where x.employee_id = ${e.id} and x.kind = 'EXPERIENCE' and x.status = 'READY')::int as letter`);
    const r = rows[0];
    const days = l.settledRunId ? 0 : await unusedDays(this.db, e, l.lastDay);
    const n: Record<LeaveStep, number> = { LOGIN: Number(r.login), PROPERTY: Number(r.property), CASH: Number(r.cash), ADVANCE: Number(r.advance), DAYS: days, COMMISSION: Number(r.commission), INTERVIEWS: Number(r.interviews), CERTIFICATE: 0 };
    return LEAVE_STEPS.map((step) => ({ step, n: n[step], done: step === 'CERTIFICATE' ? Number(r.letter) > 0 : n[step] === 0 }));
  }

  private leavingRows(where: SQL | undefined) {
    return this.db
      .select({ l: employeeLeavings, e: employees, by: users.name })
      .from(employeeLeavings)
      .innerJoin(employees, eq(employees.id, employeeLeavings.employeeId))
      .innerJoin(users, eq(users.id, employeeLeavings.askedBy))
      .where(where)
      .orderBy(asc(employeeLeavings.lastDay), asc(employees.name));
  }

  // ---------- HR's list ----------

  async moves(a: CompanyActor): Promise<Moves> {
    const today = businessDay();
    const placed = sql<boolean>`exists (select 1 from ${memberships} m where m.user_id = ${employees.userId} and m.company_id = ${employees.companyId} and m.is_active)`;
    const people = await this.db
      .select({ e: employees, gaps: GAPS, placed, on: users.isActive })
      .from(employees)
      .leftJoin(users, eq(users.id, employees.userId))
      .where(and(eq(employees.companyId, a.companyId), isNull(employees.leftOn), or(sql`${employees.startDate} >= ${addDays(today, -JOINING_DAYS)}::date`, isNull(employees.userId))))
      .orderBy(desc(employees.startDate), asc(employees.name));
    const joining = people
      .map(({ e, gaps, placed, on }): Joiner => {
        const open = { FILE: gaps.some((g) => g !== 'SALARY'), SALARY: gaps.includes('SALARY'), LOGIN: !on, PLACE: !placed };
        return { id: e.id, name: e.name, jobTitle: e.jobTitle, startDate: e.startDate, missing: JOIN_STEPS.filter((s) => open[s]) };
      })
      .filter((j) => j.missing.length || (j.startDate && j.startDate >= today));
    const rows = await this.leavingRows(
      and(eq(employeeLeavings.companyId, a.companyId), or(inArray(employeeLeavings.status, [...LIVE]), and(eq(employeeLeavings.status, 'DONE'), sql`${employeeLeavings.lastDay} >= ${addDays(today, -LEFT_DAYS)}::date`))),
    );
    const leaving = (await Promise.all(rows.map(async ({ l, e, by }) => ({ employeeId: e.id, name: e.name, jobTitle: e.jobTitle, leaving: this.item(l, by), steps: await this.steps(e, l) })))).filter(
      (x) => x.leaving.status !== 'DONE' || x.steps.some((s) => !s.done),
    );
    return { joining, leaving, letters: await this.letters(and(eq(employeeLetters.companyId, a.companyId), eq(employeeLetters.status, 'ASKED'))) };
  }

  // ---------- one person ----------

  private async sheet(e: Employee): Promise<EmployeeMoves> {
    const [row] = (await this.leavingRows(and(eq(employeeLeavings.employeeId, e.id), sql`${employeeLeavings.status} <> 'WITHDRAWN'`))).sort((x, y) => y.l.createdAt.getTime() - x.l.createdAt.getTime());
    const property = await this.db.select().from(employeeProperty).where(eq(employeeProperty.employeeId, e.id)).orderBy(desc(employeeProperty.givenOn), desc(employeeProperty.createdAt));
    return {
      leaving: row ? { ...this.item(row.l, row.by), steps: row.l.status === 'REFUSED' ? [] : await this.steps(e, row.l) } : null,
      property: property.map((p): HeldItem => ({ id: p.id, name: p.name, details: p.details, givenOn: p.givenOn, confirmedAt: p.confirmedAt?.toISOString() ?? null, returnedOn: p.returnedOn, returnNote: p.returnNote })),
      letters: await this.letters(eq(employeeLetters.employeeId, e.id)),
      noticeUntil: e.contractKind === 'FIXED' ? businessDay() : monthsAfter(businessDay(), LEAVING_LAW.noticeMonths),
    };
  }
  async ofEmployee(a: CompanyActor, id: string): Promise<EmployeeMoves> {
    return this.sheet(await this.find(this.db, a.companyId, id));
  }
  async own(a: CompanyActor): Promise<EmployeeMoves> {
    const x = await this.sheet(await this.self(this.db, a));
    // What is left to close is HR's list. They see what they hold and owe on their own page.
    return x.leaving ? { ...x, leaving: { ...x.leaving, steps: [] } } : x;
  }

  // ---------- leaving ----------

  private dates(e: Employee, lastDay: string) {
    if (e.leftOn) hrRefuse('HAS_LEFT');
    if ((e.startDate && lastDay < e.startDate) || lastDay > addDays(businessDay(), LEAVING_AHEAD_DAYS)) hrRefuse('DATES');
  }

  async resign(a: CompanyActor, b: { lastDay: string; reason: string }) {
    const e = await this.db.transaction(async (tx) => {
      const { id } = await this.self(tx, a);
      await tx.select({ id: employees.id }).from(employees).where(eq(employees.id, id)).for('update');
      const e = await this.self(tx, a);
      this.dates(e, b.lastDay);
      if (b.lastDay < businessDay()) hrRefuse('DATES');
      if (await this.live(tx, e.id)) hrRefuse('LEAVING_OPEN');
      await tx.insert(employeeLeavings).values({ companyId: a.companyId, employeeId: e.id, kind: 'RESIGNATION', status: 'ASKED', ...b, askedBy: a.userId });
      await this.log(tx, a, e.id, 'LEAVING_ASKED', { day: b.lastDay, reason: b.reason });
      return e;
    });
    await this.tells.tell(a.companyId, await this.tells.hr(a.companyId, a.userId), a.userId, 'RESIGNED', `${e.name} resigned`, b.reason, { employeeId: e.id, name: e.name, day: b.lastDay, reason: b.reason });
    return this.own(a);
  }

  async withdraw(a: CompanyActor) {
    const { e, l } = await this.db.transaction(async (tx) => {
      const { id } = await this.self(tx, a);
      await tx.select({ id: employees.id }).from(employees).where(eq(employees.id, id)).for('update');
      const e = await this.self(tx, a);
      const l = (await this.live(tx, e.id)) ?? hrRefuse('LEAVING_MOVED');
      if (!this.item(l, '').withdrawUntil) hrRefuse('LEAVING_LATE');
      await tx.update(employeeLeavings).set({ status: 'WITHDRAWN' }).where(eq(employeeLeavings.id, l.id));
      await this.log(tx, a, e.id, 'LEAVING_WITHDRAWN', { day: l.lastDay });
      return { e, l };
    });
    await this.stays(a, e, l);
    return this.own(a);
  }

  /** Everyone who heard about the last day hears that it is off. */
  private async stays(a: CompanyActor, e: Employee, l: Row) {
    const told = l.status === 'ACCEPTED' ? await this.tells.concerned(e) : [];
    await this.tells.tell(a.companyId, [...(await this.tells.hr(a.companyId, e.userId)), ...told], a.userId, 'RESIGNATION_WITHDRAWN', `${e.name} stays`, 'They are not leaving after all.', { name: e.name, day: l.lastDay });
  }

  async decide(a: CompanyActor, id: string, b: { approve: boolean; lastDay?: string; note: string | null }) {
    const { e, day } = await this.db.transaction(async (tx) => {
      const e = await this.other(tx, a, id);
      const l = await this.live(tx, id);
      if (l?.status !== 'ASKED') hrRefuse('LEAVING_MOVED');
      const day = b.lastDay ?? l.lastDay;
      if (b.approve) this.dates(e, day);
      await tx
        .update(employeeLeavings)
        .set({ status: b.approve ? 'ACCEPTED' : 'REFUSED', lastDay: day, decidedBy: a.userId, decidedAt: new Date(), note: b.note })
        .where(eq(employeeLeavings.id, l.id));
      await this.log(tx, a, id, b.approve ? 'LEAVING_ACCEPTED' : 'LEAVING_REFUSED', { day, reason: b.note });
      return { e, day };
    });
    const facts = { myWork: true, day, by: a.name, reason: b.note };
    if (b.approve) {
      await this.tells.tell(a.companyId, [e.userId], a.userId, 'RESIGNATION_ACCEPTED', 'Your resignation is accepted', `Your last day is ${day}.`, facts);
      await this.tells.announce(e, day, a.userId);
    } else await this.tells.tell(a.companyId, [e.userId], a.userId, 'RESIGNATION_REFUSED', 'Your resignation was not accepted', b.note ?? '', facts);
    return this.ofEmployee(a, id);
  }

  /** HR enters a last day itself, for a contract that ends or a paper resignation. */
  async start(a: CompanyActor, id: string, b: { kind: LeavingKind; lastDay: string; reason: string }) {
    const e = await this.db.transaction(async (tx) => {
      const e = await this.other(tx, a, id);
      this.dates(e, b.lastDay);
      if (await this.live(tx, id)) hrRefuse('LEAVING_OPEN');
      await tx.insert(employeeLeavings).values({ companyId: a.companyId, employeeId: id, ...b, status: 'ACCEPTED', askedBy: a.userId, decidedBy: a.userId, decidedAt: new Date() });
      await this.log(tx, a, id, 'LEAVING_ACCEPTED', { day: b.lastDay, reason: b.reason });
      return e;
    });
    await this.tells.announce(e, b.lastDay, a.userId);
    return this.ofEmployee(a, id);
  }

  /** They stay after all, or the last day was wrong. Not once their last salary was sent. */
  async cancel(a: CompanyActor, id: string) {
    const { e, l } = await this.db.transaction(async (tx) => {
      const e = await this.other(tx, a, id);
      const l = await this.live(tx, id);
      if (l?.status !== 'ACCEPTED' || l.settledRunId) hrRefuse('LEAVING_MOVED');
      await tx.update(employeeLeavings).set({ status: 'WITHDRAWN' }).where(eq(employeeLeavings.id, l.id));
      await this.log(tx, a, id, 'LEAVING_WITHDRAWN', { day: l.lastDay });
      return { e, l };
    });
    await this.stays(a, e, l);
    return this.ofEmployee(a, id);
  }

  // ---------- company property ----------

  async give(a: CompanyActor, id: string, b: HeldInput) {
    if (b.givenOn > businessDay()) hrRefuse('DATES');
    const e = await this.db.transaction(async (tx) => {
      const e = await this.find(tx, a.companyId, id);
      if (e.leftOn) hrRefuse('HAS_LEFT');
      await tx.insert(employeeProperty).values({ companyId: a.companyId, employeeId: id, name: b.name, details: b.details ?? null, givenOn: b.givenOn, givenBy: a.userId });
      await this.log(tx, a, id, 'PROPERTY_GIVEN', { name: b.name, day: b.givenOn });
      return e;
    });
    await this.tells.tell(a.companyId, [e.userId], a.userId, 'PROPERTY_GIVEN', `Did you receive this: ${b.name}?`, 'Confirm it in My work.', { myWork: true, item: b.name, by: a.name });
    return this.ofEmployee(a, id);
  }

  private async property(tx: Tx, companyId: string, id: string) {
    const [p] = await tx.select().from(employeeProperty).where(and(eq(employeeProperty.id, id), eq(employeeProperty.companyId, companyId))).for('update');
    if (!p) throw new NotFoundException('Property not found');
    if (p.returnedOn) hrRefuse('PROPERTY_BACK');
    return p;
  }

  async confirm(a: CompanyActor, id: string) {
    await this.db.transaction(async (tx) => {
      const e = await this.self(tx, a);
      const p = await this.property(tx, a.companyId, id);
      if (p.employeeId !== e.id) throw new NotFoundException('Property not found');
      if (!p.confirmedAt) await tx.update(employeeProperty).set({ confirmedAt: new Date() }).where(eq(employeeProperty.id, id));
    });
    return this.own(a);
  }

  async back(a: CompanyActor, id: string, b: { day: string; note: string | null }) {
    const employeeId = await this.db.transaction(async (tx) => {
      const p = await this.property(tx, a.companyId, id);
      const e = await this.find(tx, a.companyId, p.employeeId);
      if (e.userId === a.userId) hrRefuse('OWN_FILE');
      if (b.day < p.givenOn || b.day > businessDay()) hrRefuse('DATES');
      await tx.update(employeeProperty).set({ returnedOn: b.day, returnedTo: a.userId, returnNote: b.note }).where(eq(employeeProperty.id, id));
      await this.log(tx, a, e.id, 'PROPERTY_BACK', { name: p.name, day: b.day, reason: b.note });
      return e.id;
    });
    return this.ofEmployee(a, employeeId);
  }

  // ---------- letters ----------

  private async letters(where: SQL | undefined): Promise<LetterItem[]> {
    const rows = await this.db.select({ x: employeeLetters, name: employees.name }).from(employeeLetters).innerJoin(employees, eq(employees.id, employeeLetters.employeeId)).where(where).orderBy(desc(employeeLetters.createdAt)).limit(200);
    return rows.map(({ x, name }) => ({
      id: x.id,
      employeeId: x.employeeId,
      name,
      kind: x.kind,
      language: x.language,
      addressedTo: x.addressedTo,
      status: x.status,
      askedAt: x.createdAt.toISOString(),
      dueOn: addDays(businessDay(x.createdAt), LEAVING_LAW.certificateDays),
      note: x.note,
    }));
  }

  async askLetter(a: CompanyActor, b: LetterInput) {
    const e = await this.db.transaction(async (tx) => {
      const { id } = await this.self(tx, a);
      await tx.select({ id: employees.id }).from(employees).where(eq(employees.id, id)).for('update');
      const [open] = await tx.select({ id: employeeLetters.id }).from(employeeLetters).where(and(eq(employeeLetters.employeeId, id), eq(employeeLetters.kind, b.kind), eq(employeeLetters.status, 'ASKED')));
      if (open) hrRefuse('LETTER_WAITING');
      await tx.insert(employeeLetters).values({ companyId: a.companyId, employeeId: id, ...b, askedBy: a.userId });
      return this.find(tx, a.companyId, id);
    });
    await this.tells.tell(a.companyId, await this.tells.hr(a.companyId, a.userId), a.userId, 'LETTER_ASKED', `${e.name} asks for a letter`, '', { employeeId: e.id, name: e.name, letter: b.kind, moves: true });
    return this.own(a);
  }

  async cancelLetter(a: CompanyActor, id: string) {
    const e = await this.self(this.db, a);
    const [x] = await this.db
      .update(employeeLetters)
      .set({ status: 'CANCELLED' })
      .where(and(eq(employeeLetters.id, id), eq(employeeLetters.employeeId, e.id), eq(employeeLetters.status, 'ASKED')))
      .returning({ id: employeeLetters.id });
    if (!x) hrRefuse('LETTER_MOVED');
    return this.own(a);
  }

  /** HR writes one nobody asked for, such as the certificate of someone whose login is off. */
  async writeLetter(a: CompanyActor, employeeId: string, b: LetterInput): Promise<{ id: string }> {
    return this.db.transaction(async (tx) => {
      await this.other(tx, a, employeeId);
      const [x] = await tx.insert(employeeLetters).values({ companyId: a.companyId, employeeId, ...b, askedBy: a.userId }).returning({ id: employeeLetters.id });
      return x;
    });
  }

  async letter(a: CompanyActor, id: string): Promise<LetterDetail> {
    const [item] = await this.letters(and(eq(employeeLetters.id, id), eq(employeeLetters.companyId, a.companyId)));
    if (!item) throw new NotFoundException('Letter not found');
    const e = await this.find(this.db, a.companyId, item.employeeId);
    const [company] = await this.db.select({ name: companies.name }).from(companies).where(eq(companies.id, a.companyId));
    const [leaving] = await this.db.select({ day: employeeLeavings.lastDay }).from(employeeLeavings).where(and(eq(employeeLeavings.employeeId, e.id), eq(employeeLeavings.status, 'ACCEPTED')));
    const on = [businessDay(), e.leftOn ?? businessDay()].sort()[0];
    const [pay] =
      item.kind === 'SALARY'
        ? await this.db
            .select({ total: sql<string>`${employeeSalaries.salary} + ${employeeSalaries.allowances}` })
            .from(employeeSalaries)
            .where(and(eq(employeeSalaries.employeeId, e.id), eq(employeeSalaries.status, 'APPROVED'), sql`${employeeSalaries.startsOn} <= ${on}::date`))
            .orderBy(desc(employeeSalaries.startsOn), desc(employeeSalaries.createdAt))
            .limit(1)
        : [];
    // A certificate gives the last day once it is agreed. The other letters say the person works here.
    const leftOn = e.leftOn ?? (item.kind === 'EXPERIENCE' ? (leaving?.day ?? null) : null);
    return { ...item, company: company.name, nameAr: e.nameAr, idNumber: e.idNumber, jobTitle: e.jobTitle, startDate: e.startDate, leftOn, salary: pay ? Number(pay.total) : null };
  }

  async answerLetter(a: CompanyActor, id: string, b: { ready: boolean; note: string | null }): Promise<LetterDetail> {
    const { x, e } = await this.db.transaction(async (tx) => {
      const [x] = await tx.select().from(employeeLetters).where(and(eq(employeeLetters.id, id), eq(employeeLetters.companyId, a.companyId))).for('update');
      if (!x) throw new NotFoundException('Letter not found');
      const e = await this.find(tx, a.companyId, x.employeeId);
      if (e.userId === a.userId) hrRefuse('OWN_FILE');
      if (x.status !== 'ASKED') hrRefuse('LETTER_MOVED');
      await tx.update(employeeLetters).set({ status: b.ready ? 'READY' : 'REFUSED', decidedBy: a.userId, decidedAt: new Date(), note: b.note }).where(eq(employeeLetters.id, id));
      if (b.ready) await this.log(tx, a, e.id, 'LETTER_GIVEN', { letter: x.kind });
      return { x, e };
    });
    await this.tells.tell(a.companyId, [e.userId], a.userId, b.ready ? 'LETTER_READY' : 'LETTER_REFUSED', b.ready ? 'Your letter is ready' : 'HR did not write your letter', b.note ?? '', { myWork: true, letter: x.kind, reason: b.note });
    return this.letter(a, id);
  }
}

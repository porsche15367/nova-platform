import { BadRequestException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { and, asc, desc, eq, ilike, inArray, isNull, ne, or, sql, type SQL } from 'drizzle-orm';
import {
  auditChanges,
  nationalIdBirth,
  PAPERS_THAT_EXPIRE,
  TRIAL_MONTHS,
  validIdNumber,
  type EmployeeChoice,
  type EmployeeCounts,
  type EmployeeDetail,
  type EmployeeDocument,
  type EmployeeEventData,
  type EmployeeEventItem,
  type EmployeeEventType,
  type EmployeeFile,
  type EmployeeGap,
  type EmployeeInput,
  type EmployeeItem,
  type EmployeePaper,
  type EmployeePlace,
  type EmployeeView,
  type LeavingKind,
  type OwnFileInput,
  type Page,
  type SalaryInput,
  type SalaryItem,
} from '@nova/shared';
import { StorageService } from '../attachments/storage.service';
import { logLoginChange } from '../audit/audit';
import { hasRole } from '../auth/actor';
import type { CompanyActor } from '../auth/decorators';
import { keyset, type Key } from '../common/page';
import { businessDay } from '../common/time';
import { DB } from '../common/tokens';
import type { Db, DbOrTx, Tx } from '../database/db';
import { auditEvents, employeeAdvances, employeeDocuments, employeeEvents, employeeLeavings, employees, employeeSalaries, leaveAdjustments, memberships, orgUnits, users } from '../database/schema';
import { NotificationsService } from '../notifications/notifications.service';
import { OrgService } from '../org/org.service';
import { addFile } from './employment';
import { hrRefuse } from './hr.errors';
import { LeaveService } from './leave.service';

const KEYS: Key[] = [
  { col: employees.name, dir: 'asc', cast: 'text' },
  { col: employees.id, dir: 'asc', cast: 'uuid' },
];
const HISTORY = 100;
const CHOICES = 50;
/** The person's login and place changes shown beside the file's own history. */
const PLACE_EVENTS = ['LOGIN_CREATED', 'LOGIN_OFF', 'LOGIN_ON', 'ROLE_GIVEN', 'ROLE_MOVED', 'ROLE_REMOVED'] as const;

type Employee = typeof employees.$inferSelect;

const salaryIs = (status: SQL) => sql`exists (select 1 from ${employeeSalaries} s where s.employee_id = ${employees.id} and s.status = ${status})`;
const paperIs = (kind: EmployeePaper) => sql`exists (select 1 from ${employeeDocuments} d where d.employee_id = ${employees.id} and d.kind = ${kind} and d.removed_at is null)`;
const WAITING = salaryIs(sql`'PENDING'`);
/** What the file still lacks, in the order of EMPLOYEE_GAPS. */
export const GAPS = sql<EmployeeGap[]>`array_remove(array[
  case when ${employees.idNumber} is null then 'ID_NUMBER' end,
  case when ${employees.phone} is null then 'PHONE' end,
  case when ${employees.jobTitle} is null then 'JOB' end,
  case when ${employees.startDate} is null then 'START' end,
  case when ${employees.contractKind} is null then 'CONTRACT' end,
  case when not ${salaryIs(sql`'APPROVED'`)} then 'SALARY' end,
  case when not ${paperIs('ID')} then 'ID_PAPER' end,
  case when not ${paperIs('CONTRACT')} then 'CONTRACT_PAPER' end], null)`;
const VIEWS: Record<EmployeeView, SQL> = {
  WORKING: sql`${employees.leftOn} is null`,
  INCOMPLETE: sql`${employees.leftOn} is null and cardinality(${GAPS}) > 0`,
  SALARY: WAITING,
  LEFT: sql`${employees.leftOn} is not null`,
};

/** Employee files: who works in the company, on what terms, with which papers, and what they are paid. */
@Injectable()
export class EmployeesService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly org: OrgService,
    private readonly storage: StorageService,
    private readonly notify: NotificationsService,
    private readonly leaves: LeaveService,
  ) {}

  // ---------- lists ----------

  async list(a: CompanyActor, f: { q?: string; view?: EmployeeView; limit?: number; cursor?: string }): Promise<Page<EmployeeItem>> {
    const view = f.view ?? 'WORKING';
    const ks = keyset(KEYS, f, { c: a.companyId, q: f.q?.trim(), view });
    const rows = await this.db
      .select({ ...ks.select, e: employees, gaps: GAPS, waiting: sql<boolean>`${WAITING}` })
      .from(employees)
      .where(and(eq(employees.companyId, a.companyId), VIEWS[view], this.matches(f.q), ks.where))
      .orderBy(...ks.orderBy)
      .limit(ks.limit);
    const page = ks.page(rows, (r) => r);
    const places = await this.places(a.companyId, page.items.map((r) => r.e.userId));
    return {
      nextCursor: page.nextCursor,
      items: page.items.map(({ e, gaps, waiting }) => ({
        id: e.id,
        number: e.number,
        name: e.name,
        nameAr: e.nameAr,
        jobTitle: e.jobTitle,
        startDate: e.startDate,
        leftOn: e.leftOn,
        userId: e.userId,
        places: e.leftOn ? [] : (places.get(e.userId ?? '') ?? []).map(({ role, unit }) => ({ role, unit })),
        gaps,
        salaryWaiting: waiting,
      })),
    };
  }

  async counts(a: CompanyActor): Promise<EmployeeCounts> {
    const n = (view: EmployeeView) => sql<number>`count(*) filter (where ${VIEWS[view]})::int`;
    const [r] = await this.db
      .select({ WORKING: n('WORKING'), INCOMPLETE: n('INCOMPLETE'), SALARY: n('SALARY'), LEFT: n('LEFT') })
      .from(employees)
      .where(eq(employees.companyId, a.companyId));
    return r;
  }

  /** Who can be placed in the org chart: people who work here now. Only what whoever places them needs. */
  async choices(companyId: string, q?: string): Promise<EmployeeChoice[]> {
    const rows = await this.db
      .select({ id: employees.id, name: employees.name, jobTitle: employees.jobTitle, userId: employees.userId, loginOn: users.isActive })
      .from(employees)
      .leftJoin(users, eq(users.id, employees.userId))
      .where(and(eq(employees.companyId, companyId), isNull(employees.leftOn), this.matches(q)))
      .orderBy(asc(employees.name), asc(employees.id))
      .limit(CHOICES);
    const places = await this.places(companyId, rows.map((r) => r.userId));
    return rows.map((r) => ({ ...r, loginOn: !!r.loginOn, places: places.get(r.userId ?? '') ?? [] }));
  }

  private matches(q?: string): SQL | undefined {
    const like = q?.trim() ? `%${q.trim().replace(/[%_\\]/g, '')}%` : null;
    return like ? or(ilike(employees.name, like), ilike(employees.nameAr, like), ilike(employees.jobTitle, like), ilike(employees.phone, like)) : undefined;
  }

  private async places(companyId: string, userIds: Array<string | null>) {
    const ids = userIds.filter((x) => x !== null);
    const by = new Map<string, EmployeeChoice['places']>();
    if (!ids.length) return by;
    const rows = await this.db
      .select({ userId: memberships.userId, membershipId: memberships.id, orgUnitId: memberships.orgUnitId, role: memberships.role, unit: orgUnits.name })
      .from(memberships)
      .innerJoin(orgUnits, eq(orgUnits.id, memberships.orgUnitId))
      .where(and(eq(memberships.companyId, companyId), inArray(memberships.userId, ids), eq(memberships.isActive, true)))
      .orderBy(asc(memberships.createdAt));
    for (const { userId, ...p } of rows) by.set(userId, [...(by.get(userId) ?? []), p]);
    return by;
  }

  // ---------- one file ----------

  private async find(db: DbOrTx, companyId: string, id: string): Promise<Employee> {
    const [e] = await db.select().from(employees).where(and(eq(employees.id, id), eq(employees.companyId, companyId)));
    if (!e) throw new NotFoundException('Employee not found');
    return e;
  }

  private async lock(tx: Tx, companyId: string, id: string): Promise<Employee> {
    const [e] = await tx.select().from(employees).where(and(eq(employees.id, id), eq(employees.companyId, companyId))).for('update');
    if (!e) throw new NotFoundException('Employee not found');
    return e;
  }

  private async salaries(employeeId: string): Promise<SalaryItem[]> {
    const asker = this.db.select({ id: users.id, name: users.name }).from(users).as('asker');
    const decider = this.db.select({ id: users.id, name: users.name }).from(users).as('decider');
    const rows = await this.db
      .select({ s: employeeSalaries, asker: asker.name, decider: decider.name })
      .from(employeeSalaries)
      .innerJoin(asker, eq(asker.id, employeeSalaries.askedBy))
      .leftJoin(decider, eq(decider.id, employeeSalaries.decidedBy))
      .where(eq(employeeSalaries.employeeId, employeeId))
      .orderBy(desc(employeeSalaries.startsOn), desc(employeeSalaries.createdAt));
    return rows.map(({ s, asker: by, decider: judge }) => ({
      id: s.id,
      salary: s.salary,
      allowances: s.allowances,
      startsOn: s.startsOn,
      reason: s.reason,
      status: s.status,
      askedBy: { id: s.askedBy, name: by },
      askedAt: s.createdAt.toISOString(),
      decidedBy: s.decidedBy ? { id: s.decidedBy, name: judge ?? '' } : null,
      decidedAt: s.decidedAt?.toISOString() ?? null,
      note: s.note,
    }));
  }

  private async documents(employeeId: string): Promise<EmployeeDocument[]> {
    const rows = await this.db
      .select()
      .from(employeeDocuments)
      .where(and(eq(employeeDocuments.employeeId, employeeId), isNull(employeeDocuments.removedAt)))
      .orderBy(asc(employeeDocuments.createdAt));
    return rows.map((d) => ({ id: d.id, kind: d.kind, fileName: d.fileName, expiresOn: d.expiresOn, addedAt: d.createdAt.toISOString() }));
  }

  private async file(e: Employee, salaries: SalaryItem[]): Promise<EmployeeFile> {
    const today = businessDay();
    // Newest start first, so the first one that has started is the one that counts.
    const approved = salaries.filter((s) => s.status === 'APPROVED');
    return {
      id: e.id,
      number: e.number,
      name: e.name,
      nameAr: e.nameAr,
      phone: e.phone,
      idNumber: e.idNumber,
      birthDate: e.idNumber ? nationalIdBirth(e.idNumber) : null,
      address: e.address,
      emergencyName: e.emergencyName,
      emergencyPhone: e.emergencyPhone,
      jobTitle: e.jobTitle,
      startDate: e.startDate,
      trialEnd: e.trialEnd,
      contractKind: e.contractKind,
      contractEnd: e.contractEnd,
      insuranceNumber: e.insuranceNumber,
      insuredPay: e.insuredPay,
      bankName: e.bankName,
      bankAccount: e.bankAccount,
      userId: e.userId,
      leftOn: e.leftOn,
      salaryNow: approved.find((s) => s.startsOn <= today) ?? null,
      salaryNext: approved.findLast((s) => s.startsOn > today) ?? null,
      documents: await this.documents(e.id),
    };
  }

  async get(a: CompanyActor, id: string): Promise<EmployeeDetail> {
    const e = await this.find(this.db, a.companyId, id);
    const salaries = await this.salaries(id);
    const [login] = e.userId ? await this.db.select({ email: users.email, on: users.isActive }).from(users).where(eq(users.id, e.userId)) : [];
    const [{ gaps }] = await this.db.select({ gaps: GAPS }).from(employees).where(eq(employees.id, id));
    const places: EmployeePlace[] = ((await this.places(a.companyId, [e.userId])).get(e.userId ?? '') ?? []).map(({ role, unit }) => ({ role, unit }));
    return {
      ...(await this.file(e, salaries)),
      hours: { startsAt: e.startsAt?.slice(0, 5) ?? null, endsAt: e.endsAt?.slice(0, 5) ?? null, checksIn: e.checksIn },
      email: login?.email ?? null,
      loginOn: login?.on ?? false,
      leftReason: e.leftReason,
      places,
      gaps,
      salaries,
      history: await this.history(e),
    };
  }

  private async history(e: Employee): Promise<EmployeeEventItem[]> {
    const own = await this.db
      .select({ id: employeeEvents.id, type: employeeEvents.type, by: users.id, name: users.name, at: employeeEvents.createdAt, data: employeeEvents.data })
      .from(employeeEvents)
      .leftJoin(users, eq(users.id, employeeEvents.actorId))
      .where(eq(employeeEvents.employeeId, e.id))
      .orderBy(desc(employeeEvents.id))
      .limit(HISTORY);
    const org = e.userId
      ? await this.db
          .select({ id: auditEvents.id, type: auditEvents.type, by: users.id, name: users.name, at: auditEvents.createdAt, data: auditEvents.data })
          .from(auditEvents)
          .innerJoin(users, eq(users.id, auditEvents.actorId))
          .where(and(eq(auditEvents.companyId, e.companyId), eq(auditEvents.subjectId, e.userId), inArray(auditEvents.type, [...PLACE_EVENTS])))
          .orderBy(desc(auditEvents.id))
          .limit(HISTORY)
      : [];
    return [...own.map((r) => ({ ...r, id: `f${r.id}` })), ...org.map((r) => ({ ...r, id: `o${r.id}` }))]
      .sort((x, y) => y.at.getTime() - x.at.getTime())
      .slice(0, HISTORY)
      .map((r) => ({ id: r.id, type: r.type, by: r.by ? { id: r.by, name: r.name ?? '' } : null, at: r.at.toISOString(), data: r.data as EmployeeEventItem['data'] }));
  }

  private async log(tx: Tx, a: CompanyActor, employeeId: string, type: EmployeeEventType, data: EmployeeEventData = {}) {
    await tx.insert(employeeEvents).values({ companyId: a.companyId, employeeId, type, actorId: a.userId, data });
  }

  // ---------- writing the file ----------

  /** Checks that the whole file makes sense, whichever part of it was sent. */
  private async check(tx: Tx, companyId: string, f: EmployeeInput, id?: string) {
    if (f.idNumber) {
      if (!validIdNumber(f.idNumber)) hrRefuse('ID_WRONG');
      const [taken] = await tx
        .select({ id: employees.id })
        .from(employees)
        .where(and(eq(employees.companyId, companyId), eq(employees.idNumber, f.idNumber), id ? ne(employees.id, id) : undefined));
      if (taken) hrRefuse('ID_TAKEN');
    }
    if (f.contractEnd && f.contractKind !== 'FIXED') hrRefuse('DATES');
    for (const end of [f.contractEnd, f.trialEnd]) if (end && (!f.startDate || end <= f.startDate)) hrRefuse('DATES');
    if (f.trialEnd && f.startDate) {
      const last = new Date(`${f.startDate}T00:00:00Z`);
      last.setUTCMonth(last.getUTCMonth() + TRIAL_MONTHS);
      if (f.trialEnd > last.toISOString().slice(0, 10)) hrRefuse('TRIAL');
    }
  }

  async create(a: CompanyActor, b: EmployeeInput): Promise<{ id: string }> {
    const { id } = await this.db.transaction((tx) => this.make(tx, a, b));
    await this.announce(a, b);
    return { id };
  }

  /** A checked file, inside someone else's change. */
  async make(tx: Tx, a: CompanyActor, b: EmployeeInput): Promise<Employee> {
    await this.check(tx, a.companyId, b);
    return addFile(tx, { ...b, companyId: a.companyId }, a.userId);
  }

  async announce(a: CompanyActor, b: EmployeeInput) {
    // Whoever manages logins gives them one, and a place.
    const managers = (await this.org.membersByRole(a.companyId, ['GM', 'ADMIN'])).map((m) => m.userId);
    const to = [...new Set(managers.length ? managers : await this.org.ceoIds())].filter((id) => id !== a.userId);
    if (to.length) await this.notify.send(to, { companyId: a.companyId, type: 'EMPLOYEE_JOINED', title: `${b.name} joins the company`, body: 'Give them a login and a place in the org chart.', data: { name: b.name, day: b.startDate ?? null, by: a.name } });
  }

  async update(a: CompanyActor, id: string, b: Partial<EmployeeInput>) {
    await this.db.transaction(async (tx) => {
      const e = await this.lock(tx, a.companyId, id);
      const { name, nameAr, phone, idNumber, address, emergencyName, emergencyPhone, jobTitle, startDate, trialEnd, contractKind, contractEnd, insuranceNumber, insuredPay, bankName, bankAccount } = e;
      const was = { name, nameAr, phone, idNumber, address, emergencyName, emergencyPhone, jobTitle, startDate, trialEnd, contractKind, contractEnd, insuranceNumber, insuredPay, bankName, bankAccount };
      const changes = auditChanges(was, b) as NonNullable<EmployeeEventData['changes']>;
      if (!changes.length) return;
      // Where someone's pay goes is never changed by the person it is paid to.
      if (e.userId === a.userId && !hasRole(a, 'CEO') && changes.some((c) => !OWN_FIELDS.has(c.field))) hrRefuse('OWN_FILE');
      await this.check(tx, a.companyId, { ...was, ...b }, id);
      if (b.startDate) {
        const [early] = await tx
          .select({ id: employeeSalaries.id })
          .from(employeeSalaries)
          .where(and(eq(employeeSalaries.employeeId, id), inArray(employeeSalaries.status, ['PENDING', 'APPROVED']), sql`${employeeSalaries.startsOn} < ${b.startDate}::date`))
          .limit(1);
        if (early) hrRefuse('SALARY_DATE');
      }
      await tx.update(employees).set(b).where(eq(employees.id, id));
      await this.log(tx, a, id, 'FILE_CHANGED', { changes });
      // The login has the same name and phone.
      const shared = changes.filter((c) => c.field === 'name' || c.field === 'phone');
      if (e.userId && shared.length) {
        await tx
          .update(users)
          .set({ name: b.name ?? e.name, phone: b.phone === undefined ? e.phone : b.phone })
          .where(eq(users.id, e.userId));
        await logLoginChange(tx, a, e.userId, 'LOGIN_CHANGED', { changes: shared });
      }
    });
    return { ok: true };
  }

  /** The end of someone's work here. Their login goes first, because that is where their clients are handed over. */
  async leave(a: CompanyActor, id: string, b: { day: string; reason: string; kind?: LeavingKind }) {
    const today = businessDay();
    await this.db.transaction(async (tx) => {
      const e = await this.lock(tx, a.companyId, id);
      if (e.userId === a.userId) hrRefuse('OWN_FILE');
      if (e.leftOn) hrRefuse('HAS_LEFT');
      if (b.day > today || (e.startDate && b.day < e.startDate)) hrRefuse('DATES');
      if (e.userId) {
        const [working] = await tx
          .select({ id: memberships.id })
          .from(memberships)
          .innerJoin(users, eq(users.id, memberships.userId))
          .where(and(eq(memberships.userId, e.userId), eq(memberships.companyId, a.companyId), eq(memberships.isActive, true), eq(users.isActive, true)))
          .limit(1);
        if (working) hrRefuse('LOGIN_ON');
      }
      const [open] = await tx.select().from(employeeLeavings).where(and(eq(employeeLeavings.employeeId, id), inArray(employeeLeavings.status, ['ASKED', 'ACCEPTED']))).for('update');
      // The last salary was worked out for that day.
      if (open?.settledRunId && open.lastDay !== b.day) hrRefuse('LEAVING_MOVED');
      const decided = { status: 'DONE' as const, lastDay: b.day, reason: b.reason };
      if (open) await tx.update(employeeLeavings).set({ ...decided, kind: b.kind ?? open.kind, ...(open.status === 'ASKED' ? { decidedBy: a.userId, decidedAt: new Date() } : {}) }).where(eq(employeeLeavings.id, open.id));
      else await tx.insert(employeeLeavings).values({ companyId: a.companyId, employeeId: id, kind: b.kind ?? 'OTHER', ...decided, askedBy: a.userId, decidedBy: a.userId, decidedAt: new Date() });
      await tx.update(employees).set({ leftOn: b.day, leftReason: b.reason }).where(eq(employees.id, id));
      await tx
        .update(employeeSalaries)
        .set({ status: 'CANCELLED', decidedBy: a.userId, decidedAt: new Date() })
        .where(and(eq(employeeSalaries.employeeId, id), eq(employeeSalaries.status, 'PENDING')));
      await this.leaves.endAll(tx, a.userId, id, b.day);
      // Nothing is lent to someone with no salary left to pay it back from.
      await tx
        .update(employeeAdvances)
        .set({ status: 'CANCELLED' })
        .where(and(eq(employeeAdvances.employeeId, id), inArray(employeeAdvances.status, ['ASKED', 'AGREED']), sql`not exists (select 1 from finance_payments p where p.advance_id = ${employeeAdvances.id} and p.status <> 'CANCELLED')`));
      await this.log(tx, a, id, 'LEFT', { day: b.day, reason: b.reason });
    });
    return { ok: true };
  }

  async comeBack(a: CompanyActor, id: string) {
    await this.db.transaction(async (tx) => {
      const e = await this.lock(tx, a.companyId, id);
      if (!e.leftOn) return;
      await tx.update(employees).set({ leftOn: null, leftReason: null }).where(eq(employees.id, id));
      const [last] = await tx.select().from(employeeLeavings).where(and(eq(employeeLeavings.employeeId, id), eq(employeeLeavings.status, 'DONE'))).orderBy(desc(employeeLeavings.createdAt)).limit(1);
      if (last) await tx.update(employeeLeavings).set({ status: 'WITHDRAWN' }).where(eq(employeeLeavings.id, last.id));
      // Days that were paid out can't be taken again.
      const paid = last?.settledRunId ? Math.round((last.settledDays ?? 0) / 100) : 0;
      if (paid) await tx.insert(leaveAdjustments).values({ companyId: a.companyId, employeeId: id, days: -paid, reason: 'Paid with the last salary', addedBy: a.userId });
      await this.log(tx, a, id, 'CAME_BACK', { day: businessDay() });
    });
    return { ok: true };
  }

  // ---------- salary ----------

  /** HR asks and the CEO approves. What the CEO enters counts at once. */
  async askSalary(a: CompanyActor, id: string, b: SalaryInput): Promise<{ status: 'PENDING' | 'APPROVED' }> {
    const ceo = hasRole(a, 'CEO');
    const name = await this.db.transaction(async (tx) => {
      const e = await this.lock(tx, a.companyId, id);
      if (e.leftOn) hrRefuse('HAS_LEFT');
      if (e.startDate && b.startsOn < e.startDate) hrRefuse('SALARY_DATE');
      const [waiting] = await tx
        .select({ id: employeeSalaries.id })
        .from(employeeSalaries)
        .where(and(eq(employeeSalaries.employeeId, id), eq(employeeSalaries.status, 'PENDING')));
      if (waiting) hrRefuse('SALARY_WAITING');
      await tx.insert(employeeSalaries).values({
        companyId: a.companyId,
        employeeId: id,
        salary: b.salary,
        allowances: b.allowances,
        startsOn: b.startsOn,
        reason: b.reason ?? null,
        askedBy: a.userId,
        ...(ceo ? { status: 'APPROVED' as const, decidedBy: a.userId, decidedAt: new Date() } : { status: 'PENDING' as const }),
      });
      await this.log(tx, a, id, ceo ? 'SALARY_SET' : 'SALARY_ASKED', { salary: b.salary, allowances: b.allowances, day: b.startsOn, reason: b.reason });
      return e.name;
    });
    if (ceo) return { status: 'APPROVED' };
    await this.notify.send(await this.org.ceoIds(), {
      companyId: a.companyId,
      type: 'SALARY_ASKED',
      title: `A salary to approve for ${name}`,
      body: 'HR is waiting for your answer.',
      data: { employeeId: id, name, by: a.name, day: b.startsOn },
    });
    return { status: 'PENDING' };
  }

  private async waiting(tx: Tx, a: CompanyActor, id: string, salaryId: string) {
    const e = await this.lock(tx, a.companyId, id);
    const [s] = await tx.select().from(employeeSalaries).where(and(eq(employeeSalaries.id, salaryId), eq(employeeSalaries.employeeId, id)));
    if (!s) throw new NotFoundException('Salary not found');
    if (s.status !== 'PENDING') hrRefuse('SALARY_MOVED');
    return { e, s };
  }

  async decideSalary(a: CompanyActor, id: string, salaryId: string, approve: boolean, note: string | null) {
    if (!hasRole(a, 'CEO')) throw new ForbiddenException('Only the CEO approves salaries');
    const { e, s } = await this.db.transaction(async (tx) => {
      const found = await this.waiting(tx, a, id, salaryId);
      await tx
        .update(employeeSalaries)
        .set({ status: approve ? 'APPROVED' : 'REJECTED', decidedBy: a.userId, decidedAt: new Date(), note })
        .where(eq(employeeSalaries.id, salaryId));
      const { salary, allowances, startsOn } = found.s;
      await this.log(tx, a, id, approve ? 'SALARY_APPROVED' : 'SALARY_REJECTED', { salary, allowances, day: startsOn, reason: note });
      return found;
    });
    await this.notify.send([s.askedBy], {
      companyId: a.companyId,
      type: approve ? 'SALARY_APPROVED' : 'SALARY_REJECTED',
      title: `The salary for ${e.name} was ${approve ? 'approved' : 'rejected'}`,
      body: note ?? '',
      data: { employeeId: id, name: e.name, by: a.name, day: s.startsOn, reason: note },
    });
    return { ok: true };
  }

  async cancelSalary(a: CompanyActor, id: string, salaryId: string) {
    await this.db.transaction(async (tx) => {
      const { s } = await this.waiting(tx, a, id, salaryId);
      await tx.update(employeeSalaries).set({ status: 'CANCELLED', decidedBy: a.userId, decidedAt: new Date() }).where(eq(employeeSalaries.id, salaryId));
      await this.log(tx, a, id, 'SALARY_CANCELLED', { salary: s.salary, allowances: s.allowances, day: s.startsOn });
    });
    return { ok: true };
  }

  // ---------- papers ----------

  async addPaper(a: CompanyActor, id: string, file: { buffer: Buffer; originalname: string; mimetype: string; size: number }, b: { kind: EmployeePaper; expiresOn?: string | null }) {
    if (b.expiresOn && !PAPERS_THAT_EXPIRE.includes(b.kind)) throw new BadRequestException('This paper has no expiry date');
    const e = await this.find(this.db, a.companyId, id);
    if (e.userId === a.userId && !hasRole(a, 'CEO')) hrRefuse('OWN_FILE');
    const key = `${a.companyId}/employees/${id}/${randomUUID()}`;
    await this.storage.put(key, file.buffer, file.mimetype);
    return this.db.transaction(async (tx) => {
      const [d] = await tx
        .insert(employeeDocuments)
        .values({
          companyId: a.companyId,
          employeeId: id,
          kind: b.kind,
          storageKey: key,
          // Multer reads the name as latin1, which breaks Arabic names.
          fileName: Buffer.from(file.originalname, 'latin1').toString('utf8').slice(0, 200),
          mimeType: file.mimetype,
          size: file.size,
          expiresOn: b.expiresOn ?? null,
          uploadedBy: a.userId,
        })
        .returning({ id: employeeDocuments.id });
      await this.log(tx, a, id, 'PAPER_ADDED', { paper: b.kind });
      return d;
    });
  }

  async removePaper(a: CompanyActor, id: string, paperId: string) {
    await this.db.transaction(async (tx) => {
      const e = await this.lock(tx, a.companyId, id);
      if (e.userId === a.userId && !hasRole(a, 'CEO')) hrRefuse('OWN_FILE');
      const [d] = await tx
        .update(employeeDocuments)
        .set({ removedAt: new Date() })
        .where(and(eq(employeeDocuments.id, paperId), eq(employeeDocuments.employeeId, id), isNull(employeeDocuments.removedAt)))
        .returning({ kind: employeeDocuments.kind });
      if (!d) throw new NotFoundException('Paper not found');
      await this.log(tx, a, id, 'PAPER_REMOVED', { paper: d.kind });
    });
    return { ok: true };
  }

  /** A short-lived link. The caller has already been allowed to see this file. */
  async paperUrl(a: CompanyActor, id: string, paperId: string) {
    const [d] = await this.db
      .select()
      .from(employeeDocuments)
      .where(and(eq(employeeDocuments.id, paperId), eq(employeeDocuments.employeeId, id), eq(employeeDocuments.companyId, a.companyId), isNull(employeeDocuments.removedAt)));
    if (!d) throw new NotFoundException('Paper not found');
    return { url: await this.storage.signedUrl(d.storageKey, d.fileName) };
  }

  // ---------- an employee's own file ----------

  async ownId(a: CompanyActor): Promise<string> {
    const [e] = await this.db
      .select({ id: employees.id })
      .from(employees)
      .where(and(eq(employees.companyId, a.companyId), eq(employees.userId, a.userId)));
    if (!e) throw new NotFoundException({ code: 'NO_FILE', message: 'You have no employee file in this company' });
    return e.id;
  }

  async own(a: CompanyActor): Promise<EmployeeFile> {
    const id = await this.ownId(a);
    return this.file(await this.find(this.db, a.companyId, id), await this.salaries(id));
  }

  async updateOwn(a: CompanyActor, b: OwnFileInput) {
    return this.update(a, await this.ownId(a), b);
  }
}

const OWN_FIELDS: ReadonlySet<keyof EmployeeInput> = new Set(['address', 'emergencyName', 'emergencyPhone', 'phone']);

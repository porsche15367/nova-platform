import { randomUUID } from 'node:crypto';
import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, desc, eq, gte, inArray, isNull, lte, ne, or, sql, type SQL } from 'drizzle-orm';
import {
  accruedDays,
  CALENDAR_KINDS,
  FROM_BALANCE,
  LATE_KINDS,
  LEAVE_AHEAD_DAYS,
  LEAVE_BACK_DAYS,
  LEAVE_LAW,
  monthsAfter,
  nationalIdBirth,
  PAY_CHOICE_KINDS,
  serviceYear,
  yearlyDays,
  type EmployeeLeave,
  type LeaveBalance,
  type LeaveInput,
  type LeaveItem,
  type LeaveKind,
  type LeavePreview,
  type LeaveToDecide,
  type OwnLeave,
  type Role,
} from '@nova/shared';
import { StorageService } from '../attachments/storage.service';
import { hasRole } from '../auth/actor';
import type { CompanyActor } from '../auth/decorators';
import { STRUCTURE_MAX } from '../common/page';
import { addDays, businessDay } from '../common/time';
import { DB } from '../common/tokens';
import { env } from '../config/env';
import type { Db, DbOrTx, Tx } from '../database/db';
import { employeeEvents, employeeLeavings, employees, interviews, leaveAdjustments, leaveRequests, memberships, orgUnits, users } from '../database/schema';
import { NotificationsService } from '../notifications/notifications.service';
import { awayToday } from '../org/away';
import { OrgService } from '../org/org.service';
import { AttendanceService, isWorkday } from './attendance.service';
import { hrRefuse } from './hr.errors';
import { managerOf } from './manager';

type Employee = typeof employees.$inferSelect;
type Request = typeof leaveRequests.$inferSelect;

const OPEN = ['MANAGER', 'HR'] as const;
const LIVE = ['MANAGER', 'HR', 'APPROVED'] as const;
/** The week to count with until HR sets the working days. */
const USUAL_WEEK = { workDays: [0, 1, 2, 3, 4], startsAt: '09:00', endsAt: '17:00', grace: 0, since: '0001-01-01' };
const hhmm = (t: string | null) => t && t.slice(0, 5);

/** What is left on a day, counted from the year of service in which their file was opened. Unused days carry over. */
export async function leaveBalance(db: DbOrTx, e: Employee, day: string): Promise<LeaveBalance> {
  const live = await db
    .select()
    .from(leaveRequests)
    .where(and(eq(leaveRequests.employeeId, e.id), inArray(leaveRequests.kind, [...FROM_BALANCE]), inArray(leaveRequests.status, [...LIVE])));
  if (!e.startDate) return { year: null, used: 0, waiting: 0, left: 0, casualLeft: 0, annualFrom: null };
  const at = day < e.startDate ? e.startDate : day;
  const now = serviceYear(e.startDate, at);
  const opened = businessDay(e.createdAt);
  const first = serviceYear(e.startDate, opened < e.startDate ? e.startDate : opened);
  const birth = e.idNumber ? nationalIdBirth(e.idNumber) : null;
  const [{ extra }] = await db.select({ extra: sql<number>`coalesce(sum(${leaveAdjustments.days}), 0)::int` }).from(leaveAdjustments).where(eq(leaveAdjustments.employeeId, e.id));
  let given = extra;
  for (let n = Math.min(first.n, now.n); n <= now.n; n++) given += yearlyDays(e.startDate, n, birth, e.leaveDays);
  const sum = (rows: Request[]) => rows.reduce((s, r) => s + r.days, 0);
  const soFar = live.filter((r) => r.fromDay < now.next);
  const inYear = soFar.filter((r) => r.fromDay >= now.from);
  return {
    year: { from: now.from, to: addDays(now.next, -1), days: yearlyDays(e.startDate, now.n, birth, e.leaveDays) },
    used: sum(inYear.filter((r) => r.status === 'APPROVED')),
    waiting: sum(inYear.filter((r) => r.status !== 'APPROVED')),
    left: given - sum(soFar),
    casualLeft: Math.max(0, LEAVE_LAW.casualYear - sum(inYear.filter((r) => r.kind === 'CASUAL'))),
    annualFrom: monthsAfter(e.startDate, LEAVE_LAW.afterMonths),
  };
}

/** Days of leave someone who leaves is paid for, in hundredths: the last year of service counts for the part they worked. */
export async function unusedDays(db: DbOrTx, e: Employee, lastDay: string): Promise<number> {
  const b = await leaveBalance(db, e, lastDay);
  if (!b.year || lastDay < b.annualFrom!) return 0;
  return Math.max(0, (b.left - b.year.days) * 100 + accruedDays(b.year.days, b.year.from, addDays(b.year.to, 1), lastDay));
}

/** Time off: what someone has left, asking for it, and the two answers it needs. */
@Injectable()
export class LeaveService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly org: OrgService,
    private readonly notify: NotificationsService,
    private readonly storage: StorageService,
    private readonly attendance: AttendanceService,
  ) {}

  // ---------- counting ----------

  private async days(db: DbOrTx, companyId: string, b: Pick<LeaveInput, 'kind' | 'from' | 'to'>): Promise<number> {
    if (b.kind === 'HOURS') return 0;
    const c = await this.attendance.calendar(companyId, b.from, b.to, db);
    const week = { ...c, rules: c.rules ?? USUAL_WEEK };
    let n = 0;
    for (let day = b.from; day <= b.to; day = addDays(day, 1)) if (CALENDAR_KINDS.includes(b.kind) || isWorkday(week, day)) n++;
    return n;
  }

  /** Refuses a request the law, the balance or another request doesn't allow, and returns its days. */
  private async check(tx: Tx, e: Employee, b: LeaveInput, byHr: boolean): Promise<number> {
    const today = businessDay();
    if (b.to < b.from || b.from < addDays(today, -LEAVE_BACK_DAYS) || b.to > addDays(today, LEAVE_AHEAD_DAYS)) hrRefuse('LEAVE_DATES');
    if ((e.startDate && b.from < e.startDate) || (e.leftOn && b.to > e.leftOn)) hrRefuse('NOT_WORKING');
    const [leaving] = await tx.select({ day: employeeLeavings.lastDay }).from(employeeLeavings).where(and(eq(employeeLeavings.employeeId, e.id), eq(employeeLeavings.status, 'ACCEPTED')));
    if (leaving && b.to > leaving.day) hrRefuse('NOT_WORKING');
    const hours = b.kind === 'HOURS';
    if (hours !== !!(b.startsAt && b.endsAt) || (hours && (b.from !== b.to || b.endsAt! <= b.startsAt!))) hrRefuse('LEAVE_DATES');
    if (!byHr && b.from < today && !LATE_KINDS.includes(b.kind)) hrRefuse('LEAVE_PAST');
    if ((b.kind === 'OTHER' || b.kind === 'AWAY') && !b.reason) hrRefuse('LEAVE_REASON');
    const days = await this.days(tx, e.companyId, b);
    if (!hours && !days) hrRefuse('LEAVE_NO_DAYS');
    const [clash] = await tx
      .select({ id: leaveRequests.id })
      .from(leaveRequests)
      .where(and(eq(leaveRequests.employeeId, e.id), inArray(leaveRequests.status, [...LIVE]), lte(leaveRequests.fromDay, b.to), gte(leaveRequests.toDay, b.from)))
      .limit(1);
    if (clash) hrRefuse('LEAVE_OVERLAP');
    if (FROM_BALANCE.includes(b.kind)) {
      if (!e.startDate) hrRefuse('LEAVE_NO_START');
      const left = await leaveBalance(tx, e, b.from);
      if (b.kind === 'CASUAL' && days > LEAVE_LAW.casualOnce) hrRefuse('LEAVE_CASUAL_ONCE');
      if (b.kind === 'CASUAL' && days > left.casualLeft) hrRefuse('LEAVE_CASUAL_YEAR');
      if (b.kind === 'ANNUAL' && b.from < left.annualFrom!) hrRefuse('LEAVE_EARLY', { day: left.annualFrom });
      if (days > left.left) hrRefuse('LEAVE_BALANCE', { left: Math.max(0, left.left) });
    }
    const before = async (kind: LeaveKind) =>
      (await tx.select({ id: leaveRequests.id }).from(leaveRequests).where(and(eq(leaveRequests.employeeId, e.id), eq(leaveRequests.kind, kind), inArray(leaveRequests.status, [...LIVE])))).length;
    if (b.kind === 'MATERNITY' && (days > LEAVE_LAW.maternityDays || (await before('MATERNITY')) >= LEAVE_LAW.births)) hrRefuse('LEAVE_LIMIT');
    if (b.kind === 'PATERNITY' && (days > LEAVE_LAW.paternityDays || (await before('PATERNITY')) >= LEAVE_LAW.births)) hrRefuse('LEAVE_LIMIT');
    if (b.kind === 'HAJJ') {
      if (!e.startDate) hrRefuse('LEAVE_NO_START');
      if (serviceYear(e.startDate, b.from).n < LEAVE_LAW.hajjAfterYears || (await before('HAJJ'))) hrRefuse('LEAVE_HAJJ');
      if (days > LEAVE_LAW.hajjDays) hrRefuse('LEAVE_LIMIT');
    }
    return days;
  }

  private async preview(db: DbOrTx, e: Employee, b: Pick<LeaveInput, 'kind' | 'from' | 'to'>, except?: string): Promise<LeavePreview> {
    const team = e.userId
      ? await db.select({ unitId: memberships.orgUnitId }).from(memberships).where(and(eq(memberships.companyId, e.companyId), eq(memberships.userId, e.userId), eq(memberships.isActive, true)))
      : [];
    const off = team.length
      ? await db
          .selectDistinct({ name: employees.name })
          .from(leaveRequests)
          .innerJoin(employees, eq(employees.id, leaveRequests.employeeId))
          .innerJoin(memberships, and(eq(memberships.userId, employees.userId), eq(memberships.companyId, employees.companyId), eq(memberships.isActive, true)))
          .where(
            and(
              inArray(memberships.orgUnitId, team.map((t) => t.unitId)),
              ne(employees.id, e.id),
              ne(leaveRequests.kind, 'HOURS'),
              inArray(leaveRequests.status, [...LIVE]),
              lte(leaveRequests.fromDay, b.to),
              gte(leaveRequests.toDay, b.from),
            ),
          )
      : [];
    const booked = e.userId ? await this.attendance.booked(db, e.companyId, e.userId, b.from, b.to) : 0;
    const [{ interviewing }] = e.userId
      ? await db
          .select({ interviewing: sql<number>`count(*)::int` })
          .from(interviews)
          .where(and(eq(interviews.companyId, e.companyId), eq(interviews.interviewerId, e.userId), isNull(interviews.cancelledAt), gte(interviews.at, new Date()), sql`(${interviews.at} at time zone ${env().BUSINESS_TZ})::date between ${b.from}::date and ${b.to}::date`))
      : [{ interviewing: 0 }];
    // The balance already has the request itself taken off once it is sent.
    const days = await this.days(db, e.companyId, b);
    const left = FROM_BALANCE.includes(b.kind) ? (await leaveBalance(db, e, b.from)).left - (except ? 0 : days) : null;
    return { days, left, meetings: booked, interviews: interviewing, alsoOff: off.map((o) => o.name) };
  }

  // ---------- reading ----------

  private async items(where: SQL | undefined, limit = STRUCTURE_MAX): Promise<Array<{ r: Request; e: Employee; item: LeaveItem }>> {
    const name = (alias: string) => this.db.select({ id: users.id, name: users.name }).from(users).as(alias);
    const [manager, asker, decider] = [name('manager'), name('asker'), name('decider')];
    const rows = await this.db
      .select({ r: leaveRequests, e: employees, manager: manager.name, asker: asker.name, decider: decider.name })
      .from(leaveRequests)
      .innerJoin(employees, eq(employees.id, leaveRequests.employeeId))
      .innerJoin(asker, eq(asker.id, leaveRequests.askedBy))
      .leftJoin(manager, eq(manager.id, leaveRequests.managerId))
      .leftJoin(decider, eq(decider.id, leaveRequests.decidedBy))
      .where(where)
      .orderBy(desc(leaveRequests.fromDay), desc(leaveRequests.createdAt))
      .limit(limit);
    return rows.map(({ r, e, ...n }) => ({
      r,
      e,
      item: {
        id: r.id,
        employeeId: e.id,
        name: e.name,
        jobTitle: e.jobTitle,
        kind: r.kind,
        from: r.fromDay,
        to: r.toDay,
        startsAt: hhmm(r.startsAt),
        endsAt: hhmm(r.endsAt),
        reason: r.reason,
        days: r.days,
        pay: r.pay,
        status: r.status,
        manager: r.managerId ? { id: r.managerId, name: n.manager ?? '' } : null,
        askedBy: { id: r.askedBy, name: n.asker },
        askedAt: r.createdAt.toISOString(),
        decidedBy: r.decidedBy ? { id: r.decidedBy, name: n.decider ?? '' } : null,
        note: r.note,
        paper: r.paperName,
      },
    }));
  }

  private async self(db: DbOrTx, a: CompanyActor): Promise<Employee> {
    const [e] = await db.select().from(employees).where(and(eq(employees.companyId, a.companyId), eq(employees.userId, a.userId)));
    if (!e) throw new NotFoundException({ code: 'NO_FILE', message: 'You have no employee file in this company' });
    return e;
  }

  private async find(db: DbOrTx, companyId: string, id: string): Promise<Employee> {
    const [e] = await db.select().from(employees).where(and(eq(employees.id, id), eq(employees.companyId, companyId)));
    if (!e) throw new NotFoundException('Employee not found');
    return e;
  }

  private async sheet(e: Employee): Promise<OwnLeave> {
    return { balance: await leaveBalance(this.db, e, businessDay()), items: (await this.items(eq(leaveRequests.employeeId, e.id), 100)).map((x) => x.item) };
  }

  async own(a: CompanyActor): Promise<OwnLeave> {
    return this.sheet(await this.self(this.db, a));
  }

  async ofEmployee(a: CompanyActor, id: string): Promise<EmployeeLeave> {
    const e = await this.find(this.db, a.companyId, id);
    const rows = await this.db
      .select({ id: leaveAdjustments.id, days: leaveAdjustments.days, reason: leaveAdjustments.reason, by: users.name, at: leaveAdjustments.createdAt })
      .from(leaveAdjustments)
      .innerJoin(users, eq(users.id, leaveAdjustments.addedBy))
      .where(eq(leaveAdjustments.employeeId, id))
      .orderBy(desc(leaveAdjustments.createdAt));
    return { ...(await this.sheet(e)), ownDays: e.leaveDays, adjustments: rows.map((r) => ({ ...r, at: r.at.toISOString() })) };
  }

  async ownPreview(a: CompanyActor, b: Pick<LeaveInput, 'kind' | 'from' | 'to'>): Promise<LeavePreview> {
    if (b.to < b.from || b.to > addDays(businessDay(), LEAVE_AHEAD_DAYS)) hrRefuse('LEAVE_DATES');
    // Colleagues' leave is for whoever decides.
    return { ...(await this.preview(this.db, await this.self(this.db, a), b)), alsoOff: [] };
  }

  /** What waits for this reader: their own people's requests, and for HR and the CEO every open one. */
  async waiting(a: CompanyActor): Promise<LeaveToDecide[]> {
    const all = hasRole(a, 'CEO', 'HR');
    const rows = await this.items(
      and(
        eq(leaveRequests.companyId, a.companyId),
        inArray(leaveRequests.status, [...OPEN]),
        all ? undefined : and(eq(leaveRequests.status, 'MANAGER'), eq(leaveRequests.managerId, a.userId)),
      ),
    );
    const mine = rows.filter((x) => x.e.userId !== a.userId);
    return Promise.all(
      mine.map(async ({ r, e, item }) => ({ ...item, preview: await this.preview(this.db, e, { kind: r.kind, from: r.fromDay, to: r.toDay }, r.id), final: all })),
    );
  }

  /** Approved time off in the coming days, of the people this reader looks after. */
  async upcoming(a: CompanyActor): Promise<LeaveItem[]> {
    const today = businessDay();
    const people = await this.attendance.under(a);
    const rows = await this.items(
      and(
        eq(leaveRequests.companyId, a.companyId),
        eq(leaveRequests.status, 'APPROVED'),
        gte(leaveRequests.toDay, today),
        lte(leaveRequests.fromDay, addDays(today, 60)),
        people ? (people.length ? inArray(employees.userId, people) : sql`false`) : undefined,
      ),
    );
    // Managers need who is off and when, not why.
    const full = hasRole(a, 'CEO', 'HR');
    return rows.reverse().map(({ item }) => (full ? item : { ...item, reason: null, paper: null, note: null, pay: 100 }));
  }

  // ---------- asking ----------

  private payOf(kind: LeaveKind): number {
    return kind === 'UNPAID' ? 0 : 100;
  }

  private async lock(tx: Tx, id: string) {
    await tx.select({ id: employees.id }).from(employees).where(eq(employees.id, id)).for('update');
  }

  async ask(a: CompanyActor, b: LeaveInput): Promise<{ id: string }> {
    const { e, id, managerId } = await this.db.transaction(async (tx) => {
      const me = await this.self(tx, a);
      if (me.leftOn) hrRefuse('NOT_WORKING');
      await this.lock(tx, me.id);
      const days = await this.check(tx, me, b, false);
      const manager = await managerOf(tx, this.org, a.companyId, a.userId);
      const [r] = await tx
        .insert(leaveRequests)
        .values({ companyId: a.companyId, employeeId: me.id, kind: b.kind, fromDay: b.from, toDay: b.to, startsAt: b.startsAt, endsAt: b.endsAt, days, pay: this.payOf(b.kind), reason: b.reason, status: 'MANAGER', managerId: manager, askedBy: a.userId })
        .returning({ id: leaveRequests.id });
      return { e: me, id: r.id, managerId: manager };
    });
    await this.tellDeciders(a.companyId, e, b, [managerId]);
    return { id };
  }

  /** Clients keep the times they were given, so the person's manager hears about the ones booked while they are off. */
  private async askForCover(a: CompanyActor, e: Employee, b: LeaveInput) {
    if (!e.userId || b.kind === 'HOURS') return;
    const n = await this.attendance.clientsBooked(a.companyId, e.userId, b.from, b.to);
    if (!n) return;
    await this.notify.send([await managerOf(this.db, this.org, a.companyId, e.userId)], {
      companyId: a.companyId,
      type: 'LEAVE_COVER',
      title: `${e.name} is off, with clients booked: ${n}`,
      body: `From ${b.from} to ${b.to}. Move these meetings and callbacks, or give the clients to someone else.`,
      data: { name: e.name, day: b.from, until: b.to, n },
    });
  }

  private async tellDeciders(companyId: string, e: Employee, b: LeaveInput, ids: string[]) {
    await this.notify.send(ids, {
      companyId,
      type: 'LEAVE_ASKED',
      title: `${e.name} asks for time off`,
      body: `${b.from} to ${b.to}`,
      data: { leave: true, name: e.name, leaveKind: b.kind, day: b.from, until: b.to },
    });
  }

  /** HR enters a leave for someone, such as a call in the morning from someone who is ill. It counts at once. */
  async enter(a: CompanyActor, employeeId: string, b: LeaveInput & { pay?: number }): Promise<{ id: string }> {
    const { e, id } = await this.db.transaction(async (tx) => {
      const who = await this.find(tx, a.companyId, employeeId);
      if (who.userId === a.userId) hrRefuse('OWN_FILE');
      await this.lock(tx, who.id);
      const days = await this.check(tx, who, b, true);
      const pay = PAY_CHOICE_KINDS.includes(b.kind) ? (b.pay ?? 100) : this.payOf(b.kind);
      const [r] = await tx
        .insert(leaveRequests)
        .values({ companyId: a.companyId, employeeId, kind: b.kind, fromDay: b.from, toDay: b.to, startsAt: b.startsAt, endsAt: b.endsAt, days, pay, reason: b.reason, status: 'APPROVED', askedBy: a.userId, decidedBy: a.userId, decidedAt: new Date() })
        .returning({ id: leaveRequests.id });
      await this.attendance.leaveChanged(tx, who, b.from, b.to);
      return { e: who, id: r.id };
    });
    await this.tell(a, e, 'LEAVE_APPROVED', { kind: b.kind, from: b.from, to: b.to }, null);
    await this.askForCover(a, e, b);
    return { id };
  }

  /** The person takes it back while nobody has decided, or before an approved one starts. */
  async takeBack(a: CompanyActor, id: string) {
    const me = await this.self(this.db, a);
    await this.db.transaction(async (tx) => {
      const [r] = await tx.select().from(leaveRequests).where(and(eq(leaveRequests.id, id), eq(leaveRequests.employeeId, me.id))).for('update');
      if (!r) throw new NotFoundException('Request not found');
      const open = r.status === 'MANAGER' || r.status === 'HR';
      if (!open && !(r.status === 'APPROVED' && r.fromDay > businessDay())) hrRefuse('LEAVE_MOVED');
      await tx.update(leaveRequests).set({ status: 'CANCELLED', decidedBy: a.userId, decidedAt: new Date() }).where(eq(leaveRequests.id, id));
    });
    return { ok: true };
  }

  async addPaper(a: CompanyActor, id: string, file: { buffer: Buffer; originalname: string; mimetype: string; size: number }) {
    const me = await this.self(this.db, a);
    const mine = and(eq(leaveRequests.id, id), eq(leaveRequests.employeeId, me.id), inArray(leaveRequests.status, [...LIVE]));
    const [r] = await this.db.select({ id: leaveRequests.id }).from(leaveRequests).where(mine);
    if (!r) throw new NotFoundException('Request not found');
    const key = `${a.companyId}/leave/${id}/${randomUUID()}`;
    await this.storage.put(key, file.buffer, file.mimetype);
    // Multer reads the name as latin1, which breaks Arabic names.
    const paperName = Buffer.from(file.originalname, 'latin1').toString('utf8').slice(0, 200);
    await this.db.update(leaveRequests).set({ paperKey: key, paperName, paperType: file.mimetype, paperSize: file.size }).where(mine);
    return { ok: true };
  }

  /** The paper is for the person who sent it, HR and the CEO: it can say what someone is ill with. */
  async paperUrl(a: CompanyActor, id: string) {
    const [x] = await this.db.select({ r: leaveRequests, userId: employees.userId }).from(leaveRequests).innerJoin(employees, eq(employees.id, leaveRequests.employeeId)).where(and(eq(leaveRequests.id, id), eq(leaveRequests.companyId, a.companyId)));
    if (!x?.r.paperKey || !(x.userId === a.userId || hasRole(a, 'CEO', 'HR'))) throw new NotFoundException('Paper not found');
    return { url: await this.storage.signedUrl(x.r.paperKey, x.r.paperName ?? 'paper') };
  }

  // ---------- deciding ----------

  /** The manager's yes sends it on to HR. HR's answer, or the CEO's, is the last one, even before the manager's. */
  async decide(a: CompanyActor, id: string, b: { approve: boolean; note: string | null; pay?: number }) {
    const { r, e, done } = await this.db.transaction(async (tx) => {
      const [found] = await tx.select().from(leaveRequests).where(and(eq(leaveRequests.id, id), eq(leaveRequests.companyId, a.companyId))).for('update');
      if (!found) throw new NotFoundException('Request not found');
      const who = await this.find(tx, a.companyId, found.employeeId);
      if (who.userId === a.userId) hrRefuse('OWN_FILE');
      const last = hasRole(a, 'CEO', 'HR');
      if (!last && found.managerId !== a.userId) throw new NotFoundException('Request not found');
      if (found.status !== 'MANAGER' && !(last && found.status === 'HR')) hrRefuse('LEAVE_MOVED');
      const now = new Date();
      if (b.approve && !last) {
        await tx.update(leaveRequests).set({ status: 'HR', managerSaidAt: now }).where(eq(leaveRequests.id, id));
        return { r: found, e: who, done: false };
      }
      const pay = last && b.pay !== undefined && PAY_CHOICE_KINDS.includes(found.kind) ? b.pay : found.pay;
      await tx
        .update(leaveRequests)
        .set({ status: b.approve ? 'APPROVED' : 'REJECTED', decidedBy: a.userId, decidedAt: now, note: b.note, pay })
        .where(eq(leaveRequests.id, id));
      if (b.approve) await this.attendance.leaveChanged(tx, who, found.fromDay, found.toDay);
      return { r: found, e: who, done: true };
    });
    const what = { kind: r.kind, from: r.fromDay, to: r.toDay };
    if (done) await this.tell(a, e, b.approve ? 'LEAVE_APPROVED' : 'LEAVE_REJECTED', what, b.note);
    if (done && b.approve) await this.askForCover(a, e, what);
    else await this.tellDeciders(a.companyId, e, what, await this.attendance.deciders(a.companyId, e.userId));
    return { ok: true };
  }

  /** HR ends an approved leave sooner, or cancels it when no last day is given. The days after it are working days again. */
  async cut(a: CompanyActor, id: string, lastDay: string | null, note: string) {
    const { r, e } = await this.db.transaction(async (tx) => {
      const [found] = await tx.select().from(leaveRequests).where(and(eq(leaveRequests.id, id), eq(leaveRequests.companyId, a.companyId))).for('update');
      if (!found) throw new NotFoundException('Request not found');
      const who = await this.find(tx, a.companyId, found.employeeId);
      if (who.userId === a.userId) hrRefuse('OWN_FILE');
      if (found.status !== 'APPROVED') hrRefuse('LEAVE_MOVED');
      if (lastDay && (lastDay < found.fromDay || lastDay >= found.toDay)) hrRefuse('LEAVE_DATES');
      await this.lock(tx, who.id);
      await this.end(tx, a.userId, found, lastDay, note);
      await this.attendance.leaveChanged(tx, who, lastDay ? addDays(lastDay, 1) : found.fromDay, found.toDay);
      return { r: found, e: who };
    });
    await this.tell(a, e, 'LEAVE_CHANGED', { kind: r.kind, from: r.fromDay, to: lastDay ?? r.toDay }, note);
    return { ok: true };
  }

  private async end(tx: Tx, by: string, r: Request, lastDay: string | null, note: string | null) {
    const set = lastDay
      ? { toDay: lastDay, days: await this.days(tx, r.companyId, { kind: r.kind, from: r.fromDay, to: lastDay }), note }
      : { status: 'CANCELLED' as const, note };
    await tx.update(leaveRequests).set({ ...set, decidedBy: by, decidedAt: new Date() }).where(eq(leaveRequests.id, r.id));
  }

  /** When someone leaves the company, what they asked for ends with their last day. */
  async endAll(tx: Tx, by: string, employeeId: string, lastDay: string) {
    const rows = await tx.select().from(leaveRequests).where(and(eq(leaveRequests.employeeId, employeeId), inArray(leaveRequests.status, [...LIVE]), or(inArray(leaveRequests.status, [...OPEN]), sql`${leaveRequests.toDay} > ${lastDay}::date`)));
    for (const r of rows) await this.end(tx, by, r, r.status === 'APPROVED' && r.fromDay <= lastDay ? lastDay : null, r.note);
  }

  /** New working days or holidays change how many days a leave takes, from a day on. */
  async recount(companyId: string, from: string) {
    await this.db.transaction(async (tx) => {
      const rows = await tx
        .select()
        .from(leaveRequests)
        .where(and(eq(leaveRequests.companyId, companyId), inArray(leaveRequests.status, [...LIVE]), ne(leaveRequests.kind, 'HOURS'), gte(leaveRequests.toDay, from)))
        .for('update');
      for (const r of rows) {
        const days = await this.days(tx, companyId, { kind: r.kind, from: r.fromDay, to: r.toDay });
        if (days !== r.days) await tx.update(leaveRequests).set({ days }).where(eq(leaveRequests.id, r.id));
      }
    });
  }

  private async tell(a: CompanyActor, e: Employee, type: 'LEAVE_APPROVED' | 'LEAVE_REJECTED' | 'LEAVE_CHANGED', b: { kind: LeaveKind; from: string; to: string }, reason: string | null) {
    if (!e.userId) return;
    const title = type === 'LEAVE_APPROVED' ? 'Your time off was approved' : type === 'LEAVE_REJECTED' ? 'Your time off was refused' : 'HR changed your time off';
    await this.notify.send([e.userId], { companyId: a.companyId, type, title, body: `${b.from} to ${b.to}`, data: { myWork: true, leaveKind: b.kind, day: b.from, until: b.to, by: a.name, reason } });
  }

  // ---------- the balance ----------

  async adjust(a: CompanyActor, employeeId: string, days: number, reason: string) {
    await this.db.transaction(async (tx) => {
      const e = await this.find(tx, a.companyId, employeeId);
      if (e.userId === a.userId && !hasRole(a, 'CEO')) hrRefuse('OWN_FILE');
      await tx.insert(leaveAdjustments).values({ companyId: a.companyId, employeeId, days, reason, addedBy: a.userId });
      await tx.insert(employeeEvents).values({ companyId: a.companyId, employeeId, type: 'LEAVE_ADJUSTED', actorId: a.userId, data: { days, reason } });
    });
    return { ok: true };
  }

  async setOwnDays(a: CompanyActor, employeeId: string, days: number | null) {
    await this.db.transaction(async (tx) => {
      const e = await this.find(tx, a.companyId, employeeId);
      if (e.userId === a.userId && !hasRole(a, 'CEO')) hrRefuse('OWN_FILE');
      if (e.leaveDays === days) return;
      await tx.update(employees).set({ leaveDays: days }).where(eq(employees.id, employeeId));
      await tx.insert(employeeEvents).values({ companyId: a.companyId, employeeId, type: 'LEAVE_DAYS_SET', actorId: a.userId, data: { days } });
    });
    return { ok: true };
  }
}

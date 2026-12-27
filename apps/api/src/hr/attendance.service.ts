import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, desc, eq, gte, inArray, isNull, lte, ne, or, sql } from 'drizzle-orm';
import {
  FIX_DAYS,
  lateAndEarly,
  LOCATION_SLACK_M,
  LOCATION_WORST_M,
  metersBetween,
  minutesOf,
  type AttendanceBoard,
  type AttendanceDay,
  type AttendanceFix,
  type AttendanceMonth,
  type AttendanceRules,
  type AttendanceSetup,
  type AttendanceState,
  type AttendanceStatus,
  type AttendanceSums,
  type AttendanceToday,
  type CheckInput,
  type CheckPlace,
  type ClientMeeting,
  type DayFixInput,
  type FixInput,
  type OwnHours,
  type Role,
  type WorkPlaceInput,
} from '@nova/shared';
import { hasRole, unitsWithRole } from '../auth/actor';
import type { CompanyActor } from '../auth/decorators';
import { STRUCTURE_MAX, warnIfCapped } from '../common/page';
import { addDays, businessDay, businessTime } from '../common/time';
import { DB } from '../common/tokens';
import { env } from '../config/env';
import type { Db, DbOrTx, Tx } from '../database/db';
import { attendanceClosed, attendanceDays, attendanceFixes, attendanceRules, clients, employeeEvents, employees, holidays, leads, leaveRequests, memberships, orgUnits, users, workPlaces } from '../database/schema';
import { NotificationsService } from '../notifications/notifications.service';
import { OrgService } from '../org/org.service';
import { hrRefuse } from './hr.errors';

type Employee = typeof employees.$inferSelect;
type DayRow = typeof attendanceDays.$inferSelect;
type Leave = typeof leaveRequests.$inferSelect;
type Meeting = { leadId: string; client: string; at: Date; ahead: boolean };

/** What a company's calendar says: its hours, and the days off among the days asked about. */
export interface WorkCalendar {
  rules: AttendanceRules | null;
  holidays: Map<string, string>;
  /** Approved leave that touches these days. */
  leaves: Leave[];
}
/** Someone who works here, and whether they can check in at all. */
export interface Worker {
  e: Employee;
  canCheckIn: boolean;
}

const hhmm = (t: string) => t.slice(0, 5);
const weekday = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay();
export const isWorkday = (c: WorkCalendar, day: string) => !!c.rules && c.rules.workDays.includes(weekday(day)) && !c.holidays.has(day);

/** Who checked in and out, where and when. Late and absent are worked out from the company's hours and the client meetings in Nova. */
@Injectable()
export class AttendanceService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly org: OrgService,
    private readonly notify: NotificationsService,
  ) {}

  // ---------- the calendar ----------

  async calendar(companyId: string, from: string, to: string, db: DbOrTx = this.db): Promise<WorkCalendar> {
    const [r] = await db.select().from(attendanceRules).where(eq(attendanceRules.companyId, companyId)).orderBy(desc(attendanceRules.id)).limit(1);
    const leaves = await db
      .select()
      .from(leaveRequests)
      .where(and(eq(leaveRequests.companyId, companyId), eq(leaveRequests.status, 'APPROVED'), lte(leaveRequests.fromDay, to), gte(leaveRequests.toDay, from)));
    const off = await db.select().from(holidays).where(and(eq(holidays.companyId, companyId), gte(holidays.day, from), lte(holidays.day, to)));
    return {
      rules: r ? { workDays: r.workDays, startsAt: hhmm(r.startsAt), endsAt: hhmm(r.endsAt), grace: r.grace, since: r.since } : null,
      holidays: new Map(off.map((h) => [h.day, h.name])),
      leaves,
    };
  }

  /** The hours that count for someone on a day. Nothing is due on a day off, before the start, or from people who don't check in. */
  hours(c: WorkCalendar, e: Employee, day: string) {
    const grace = c.rules?.grace ?? 0;
    const leave = this.leaveOn(c, e.id, day);
    if (!isWorkday(c, day) || day < c.rules!.since || !e.checksIn || (leave && leave.kind !== 'HOURS')) return { dueIn: null, dueOut: null, grace };
    let [dueIn, dueOut] = [hhmm(e.startsAt ?? c.rules!.startsAt), hhmm(e.endsAt ?? c.rules!.endsAt)];
    // A permission at either end of the day moves that end.
    if (leave) {
      const [from, to] = [hhmm(leave.startsAt!), hhmm(leave.endsAt!)];
      if (from <= dueIn && to < dueOut) dueIn = to > dueIn ? to : dueIn;
      else if (to >= dueOut && from > dueIn) dueOut = from < dueOut ? from : dueOut;
    }
    return { dueIn, dueOut, grace };
  }

  /** Someone's approved leave on a day. A whole day comes before a permission of some hours. */
  leaveOn(c: WorkCalendar, employeeId: string, day: string): Leave | undefined {
    const on = c.leaves.filter((l) => l.employeeId === employeeId && l.fromDay <= day && l.toDay >= day);
    return on.find((l) => l.kind !== 'HOURS') ?? on[0];
  }

  /**
   * Each person's client meetings outside the office on these days, the earliest first. A meeting counts when it was booked
   * before its time and nothing else was recorded with the client before it, so a moved or cancelled one doesn't. `ahead`
   * marks the ones booked before that day. The
   * record of actions never changes, so neither does the answer.
   */
  async meetings(companyId: string, userIds: string[], from: string, to: string, db: DbOrTx = this.db): Promise<Map<string, Meeting[]>> {
    const by = new Map<string, Meeting[]>();
    if (!userIds.length) return by;
    const tz = env().BUSINESS_TZ;
    const { rows } = await db.execute(sql`
      select a.user_id, a.lead_id, a.meeting_at, c.name, a.created_at < (a.meeting_at at time zone ${tz})::date::timestamp at time zone ${tz} as ahead, (a.meeting_at at time zone ${tz})::date::text as day
        from lead_actions a
        join ${leads} l on l.id = a.lead_id join ${clients} c on c.id = l.client_id
       where a.company_id = ${companyId} and a.user_id in (${sql.join(userIds.map((u) => sql`${u}::uuid`), sql`, `)})
         and a.meeting_place = 'SITE' and a.created_at <= a.meeting_at
         and a.meeting_at >= ${from}::date::timestamp at time zone ${tz} and a.meeting_at < (${to}::date + 1)::timestamp at time zone ${tz}
         and not exists (select 1 from lead_actions b where b.lead_id = a.lead_id and b.created_at > a.created_at and b.created_at < a.meeting_at)
       order by a.meeting_at`);
    for (const r of rows) {
      const key = `${r.user_id}:${r.day}`;
      by.set(key, [...(by.get(key) ?? []), { leadId: r.lead_id as string, client: r.name as string, at: new Date(r.meeting_at as string), ahead: r.ahead as boolean }]);
    }
    return by;
  }

  /**
   * The meeting that is at or before the start of work, which stands for the morning check-in. It has to be booked before the
   * day: one booked that same morning would let anyone excuse themselves for being late or not coming.
   */
  morning(list: Meeting[] | undefined, dueIn: string | null): Meeting | null {
    const first = list?.find((m) => m.ahead);
    return first && dueIn && minutesOf(businessTime(first.at)) <= minutesOf(dueIn) ? first : null;
  }

  /** People who worked here on some day between the two. */
  async workers(companyId: string, from: string, to: string, db: DbOrTx = this.db, employeeId?: string): Promise<Worker[]> {
    const rows = await db
      .select({ e: employees, on: users.isActive })
      .from(employees)
      .leftJoin(users, eq(users.id, employees.userId))
      .where(
        and(
          eq(employees.companyId, companyId),
          employeeId ? eq(employees.id, employeeId) : undefined,
          sql`coalesce(${employees.startDate}, '-infinity') <= ${to}::date and coalesce(${employees.leftOn}, 'infinity') >= ${from}::date`,
        ),
      )
      .orderBy(asc(employees.name), asc(employees.id))
      .limit(STRUCTURE_MAX);
    return warnIfCapped(rows, 'Attendance').map((r) => ({ e: r.e, canCheckIn: !!r.on && r.e.checksIn }));
  }

  // ---------- reading a day ----------

  private read(c: WorkCalendar, w: Worker, day: string, row: DayRow | undefined, list: Meeting[] | undefined, more: { clients: Map<string, string>; fixes: Map<string, { by: string; reason: string }> }): AttendanceDay {
    const h = row ? { dueIn: row.dueIn && hhmm(row.dueIn), dueOut: row.dueOut && hhmm(row.dueOut) } : this.hours(c, w.e, day);
    const leave = this.leaveOn(c, w.e.id, day);
    const off = !!leave && leave.kind !== 'HOURS' && isWorkday(c, day);
    const morning = row ? null : this.morning(list, h.dueIn);
    let state: AttendanceState;
    if (off && (!row || (row.status !== 'PRESENT' && !row.fixId))) state = 'LEAVE';
    else if (row) state = row.status === 'PRESENT' && row.late > 0 ? 'LATE' : row.status;
    else if (!w.e.checksIn) state = 'FREE';
    else if (!h.dueIn) state = 'OFF';
    else if (!w.canCheckIn || day < businessDay()) state = 'NO_LOGIN';
    else state = morning ? 'EXCUSED' : 'NOT_YET';
    const meeting: ClientMeeting | null =
      row?.meetingLeadId && row.meetingAt
        ? { leadId: row.meetingLeadId, client: more.clients.get(row.meetingLeadId) ?? '', at: row.meetingAt.toISOString() }
        : morning && { leadId: morning.leadId, client: morning.client, at: morning.at.toISOString() };
    return {
      day,
      state,
      holiday: c.holidays.get(day) ?? null,
      dueIn: h.dueIn,
      dueOut: h.dueOut,
      checkIn: row?.checkIn ? businessTime(row.checkIn) : null,
      checkOut: row?.checkOut ? businessTime(row.checkOut) : null,
      inAt: row?.inAt ?? null,
      outAt: row?.outAt ?? null,
      late: row?.late ?? 0,
      early: row?.early ?? 0,
      meeting,
      fix: (row?.fixId && more.fixes.get(row.fixId)) || null,
      leave: leave?.kind ?? null,
    };
  }

  /** The names behind the rows: clients of meetings, and who corrected a day. */
  private async more(rows: DayRow[]) {
    const leadIds = [...new Set(rows.map((r) => r.meetingLeadId).filter((x) => x !== null))];
    const fixIds = rows.map((r) => r.fixId).filter((x) => x !== null);
    const names = leadIds.length
      ? await this.db.select({ id: leads.id, name: clients.name }).from(leads).innerJoin(clients, eq(clients.id, leads.clientId)).where(inArray(leads.id, leadIds))
      : [];
    const fixes = fixIds.length
      ? await this.db
          .select({ id: attendanceFixes.id, by: users.name, reason: attendanceFixes.reason })
          .from(attendanceFixes)
          .innerJoin(users, eq(users.id, attendanceFixes.decidedBy))
          .where(inArray(attendanceFixes.id, fixIds))
      : [];
    return { clients: new Map(names.map((n) => [n.id, n.name])), fixes: new Map(fixes.map((f) => [f.id, { by: f.by, reason: f.reason }])) };
  }

  private async ready(c: WorkCalendar, companyId: string): Promise<boolean> {
    if (!c.rules) return false;
    const [p] = await this.db.select({ id: workPlaces.id }).from(workPlaces).where(and(eq(workPlaces.companyId, companyId), isNull(workPlaces.removedAt))).limit(1);
    return !!p;
  }

  /** The logins a manager looks after: everyone in their units but themselves. Null for those who see the whole company. */
  async under(a: CompanyActor): Promise<string[] | null> {
    if (hasRole(a, 'CEO', 'HR', 'GM', 'DIRECTOR')) return null;
    const own = [...unitsWithRole(a, 'SALES_MANAGER'), ...unitsWithRole(a, 'TEAM_LEADER')];
    if (!own.length) return [];
    const rows = await this.db
      .selectDistinct({ userId: memberships.userId })
      .from(memberships)
      .innerJoin(orgUnits, eq(orgUnits.id, memberships.orgUnitId))
      .where(and(eq(memberships.companyId, a.companyId), eq(memberships.isActive, true), or(inArray(orgUnits.id, own), inArray(orgUnits.parentId, own)), ne(memberships.userId, a.userId)));
    return rows.map((r) => r.userId);
  }

  /** How many clients someone has to meet or call back between two days, for whoever covers for them. */
  async clientsBooked(companyId: string, userId: string, from: string, to: string): Promise<number> {
    const tz = env().BUSINESS_TZ;
    const at = sql`case ${leads.status} when 'MEETING' then ${leads.meetingAt} when 'CALL_BACK' then ${leads.callbackAt} end`;
    const [{ n }] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(leads)
      .where(and(eq(leads.companyId, companyId), eq(leads.holderUserId, userId), sql`${at} >= greatest(now(), ${from}::date::timestamp at time zone ${tz}) and ${at} < (${to}::date + 1)::timestamp at time zone ${tz}`));
    return n;
  }

  /** How many client meetings of someone are booked between two days, wherever they are. */
  async booked(db: DbOrTx, companyId: string, userId: string, from: string, to: string): Promise<number> {
    const tz = env().BUSINESS_TZ;
    const [{ n }] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(leads)
      .where(
        and(
          eq(leads.companyId, companyId),
          eq(leads.holderUserId, userId),
          eq(leads.status, 'MEETING'),
          sql`${leads.meetingAt} >= greatest(now(), ${from}::date::timestamp at time zone ${tz}) and ${leads.meetingAt} < (${to}::date + 1)::timestamp at time zone ${tz}`,
        ),
      );
    return n;
  }

  /** One day for everyone the reader may see: the whole company for HR and its top, their own unit for managers. */
  async board(a: CompanyActor, day = businessDay()): Promise<AttendanceBoard> {
    const c = await this.calendar(a.companyId, day, day);
    const proof = hasRole(a, 'CEO', 'HR');
    let workers = await this.workers(a.companyId, day, day);
    const places = await this.db
      .select({ userId: memberships.userId, unitId: orgUnits.id, unit: orgUnits.name })
      .from(memberships)
      .innerJoin(orgUnits, eq(orgUnits.id, memberships.orgUnitId))
      .where(and(eq(memberships.companyId, a.companyId), eq(memberships.isActive, true)))
      .orderBy(asc(memberships.createdAt));
    const under = await this.under(a);
    if (under) workers = workers.filter((w) => w.e.userId && under.includes(w.e.userId));
    const unit = new Map<string, string>();
    for (const p of places) if (!unit.has(p.userId)) unit.set(p.userId, p.unit);
    const all = await this.db.select().from(attendanceDays).where(and(eq(attendanceDays.companyId, a.companyId), eq(attendanceDays.day, day)));
    const rows = new Map(all.map((r) => [r.employeeId, r]));
    const userIds = workers.map((w) => w.e.userId).filter((x) => x !== null);
    const [more, meetings] = [await this.more(all), await this.meetings(a.companyId, userIds, day, day)];
    const offices = proof ? new Map((await this.db.select({ id: workPlaces.id, name: workPlaces.name }).from(workPlaces).where(eq(workPlaces.companyId, a.companyId))).map((p) => [p.id, p.name])) : new Map<string, string>();
    const names = new Map(workers.map((w) => [w.e.id, w.e.name]));
    return {
      ready: await this.ready(c, a.companyId),
      day,
      holiday: c.holidays.get(day) ?? null,
      workday: isWorkday(c, day),
      items: workers.map((w) => {
        const row = rows.get(w.e.id);
        return {
          ...this.read(c, w, day, row, meetings.get(`${w.e.userId}:${day}`), more),
          employeeId: w.e.id,
          name: w.e.name,
          jobTitle: w.e.jobTitle,
          unit: (w.e.userId && unit.get(w.e.userId)) || null,
          mine: w.e.userId === a.userId,
          proof:
            proof && row
              ? {
                  office: (row.placeId && offices.get(row.placeId)) || null,
                  in: row.inLat !== null && row.inLng !== null ? { lat: row.inLat, lng: row.inLng } : null,
                  out: row.outLat !== null && row.outLng !== null ? { lat: row.outLat, lng: row.outLng } : null,
                  sharedWith: row.device ? all.filter((o) => o.device === row.device && o.employeeId !== row.employeeId).map((o) => names.get(o.employeeId) ?? '') : [],
                }
              : null,
        };
      }),
    };
  }

  /** One person's month, up to today. */
  async month(companyId: string, employeeId: string, month = businessDay().slice(0, 7)): Promise<AttendanceMonth> {
    const today = businessDay();
    const first = `${month}-01`;
    const next = new Date(`${first}T00:00:00Z`);
    next.setUTCMonth(next.getUTCMonth() + 1);
    const last = [addDays(next.toISOString().slice(0, 10), -1), today].sort()[0];
    const c = await this.calendar(companyId, first, last);
    const [w] = await this.workers(companyId, '-infinity', 'infinity', this.db, employeeId);
    if (!w) throw new NotFoundException('Employee not found');
    const list = await this.db.select().from(attendanceDays).where(and(eq(attendanceDays.employeeId, employeeId), gte(attendanceDays.day, first), lte(attendanceDays.day, last)));
    const rows = new Map(list.map((r) => [r.day, r]));
    const more = await this.more(list);
    const meetings = w.e.userId ? await this.meetings(companyId, [w.e.userId], today, today) : new Map<string, Meeting[]>();
    const days: AttendanceDay[] = [];
    for (let day = last; day >= first; day = addDays(day, -1)) {
      const row = rows.get(day);
      if (!row && (!c.rules || day < c.rules.since || (w.e.startDate && day < w.e.startDate) || (w.e.leftOn && day > w.e.leftOn))) continue;
      days.push(this.read(c, w, day, row, meetings.get(`${w.e.userId}:${day}`), more));
    }
    return { ready: await this.ready(c, companyId), month, days, sums: { ...sumsOf(list), leave: days.filter((d) => d.state === 'LEAVE').length }, fixes: await this.fixes(companyId, { employeeId, from: first, to: last }) };
  }

  // ---------- checking in and out ----------

  private async self(db: DbOrTx, a: CompanyActor): Promise<Worker> {
    const [e] = await db
      .select()
      .from(employees)
      .where(and(eq(employees.companyId, a.companyId), eq(employees.userId, a.userId)));
    if (!e) throw new NotFoundException({ code: 'NO_FILE', message: 'You have no employee file in this company' });
    return { e, canCheckIn: e.checksIn };
  }

  async ownId(a: CompanyActor): Promise<string> {
    return (await this.self(this.db, a)).e.id;
  }

  async today(a: CompanyActor): Promise<AttendanceToday> {
    const w = await this.self(this.db, a);
    const now = businessTime();
    const day = businessDay();
    const c = await this.calendar(a.companyId, day, day);
    const startsOn = w.e.startDate && w.e.startDate > day ? w.e.startDate : null;
    const [row] = await this.db.select().from(attendanceDays).where(and(eq(attendanceDays.employeeId, w.e.id), eq(attendanceDays.day, day)));
    const list = (await this.meetings(a.companyId, [a.userId], day, day)).get(`${a.userId}:${day}`);
    const d = this.read(c, w, day, row, list, await this.more(row ? [row] : []));
    const ready = (await this.ready(c, a.companyId)) && day >= c.rules!.since;
    const due = !ready || startsOn || !d.dueIn || !d.dueOut ? null : d.state === 'NOT_YET' && now < d.dueOut ? 'IN' : d.checkIn && !d.checkOut && now >= d.dueOut ? 'OUT' : null;
    return { ready, day: d, away: list?.[0] ? { leadId: list[0].leadId, client: list[0].client, at: list[0].at.toISOString() } : null, due, startsOn };
  }

  /** Where they are standing: inside an office, or away with a client meeting today. Anywhere else is refused. */
  private async where(tx: Tx, companyId: string, at: CheckInput, meeting: Meeting | undefined): Promise<{ place: CheckPlace; officeId: string | null }> {
    const offices = await tx.select().from(workPlaces).where(and(eq(workPlaces.companyId, companyId), isNull(workPlaces.removedAt)));
    if (!offices.length) hrRefuse('NOT_READY');
    const near = offices.map((o) => ({ o, m: metersBetween(o, at) })).sort((x, y) => x.m - x.o.radius - (y.m - y.o.radius))[0];
    const exact = at.accuracy <= LOCATION_WORST_M;
    if (exact && near.m <= near.o.radius + Math.min(at.accuracy, LOCATION_SLACK_M)) return { place: 'OFFICE', officeId: near.o.id };
    if (meeting) return { place: 'MEETING', officeId: null };
    if (!exact) hrRefuse('VAGUE');
    hrRefuse('FAR', { meters: near.m, office: near.o.name });
  }

  async checkIn(a: CompanyActor, at: CheckInput): Promise<AttendanceToday> {
    await this.db.transaction(async (tx) => {
      const { e } = await this.self(tx, a);
      if (e.leftOn || (e.startDate && e.startDate > businessDay())) hrRefuse('NOT_WORKING');
      // One at a time for each person, so two taps never make two check-ins.
      await tx.select({ id: employees.id }).from(employees).where(eq(employees.id, e.id)).for('update');
      const now = new Date();
      const day = businessDay(now);
      const c = await this.calendar(a.companyId, day, day, tx);
      if (!c.rules || day < c.rules.since) hrRefuse('NOT_READY');
      const [row] = await tx.select().from(attendanceDays).where(and(eq(attendanceDays.employeeId, e.id), eq(attendanceDays.day, day)));
      if (row?.checkIn) hrRefuse('ALREADY_IN');
      const list = (await this.meetings(a.companyId, [a.userId], day, day, tx)).get(`${a.userId}:${day}`);
      const { place, officeId } = await this.where(tx, a.companyId, at, list?.[0]);
      const h = this.hours(c, e, day);
      const morning = this.morning(list, h.dueIn);
      const used = morning ?? (place === 'MEETING' ? list![0] : null);
      const line = {
        status: 'PRESENT' as const,
        dueIn: h.dueIn,
        dueOut: h.dueOut,
        checkIn: now,
        inAt: place,
        placeId: officeId,
        ...(place === 'MEETING' ? { inLat: at.lat, inLng: at.lng } : {}),
        device: at.device ?? null,
        meetingLeadId: used?.leadId ?? null,
        meetingAt: used?.at ?? null,
        late: lateAndEarly(h, businessTime(now), null, !!morning).late,
      };
      await tx.insert(attendanceDays).values({ companyId: a.companyId, employeeId: e.id, day, ...line }).onConflictDoUpdate({ target: [attendanceDays.employeeId, attendanceDays.day], set: line });
    });
    return this.today(a);
  }

  /** The last one of the day counts, so a check-out by mistake is put right by checking out again. */
  async checkOut(a: CompanyActor, at: CheckInput): Promise<AttendanceToday> {
    await this.db.transaction(async (tx) => {
      const { e } = await this.self(tx, a);
      const now = new Date();
      const day = businessDay(now);
      const [row] = await tx
        .select()
        .from(attendanceDays)
        .where(and(eq(attendanceDays.employeeId, e.id), eq(attendanceDays.day, day)))
        .for('update');
      if (!row?.checkIn) hrRefuse('NOT_IN');
      const list = (await this.meetings(a.companyId, [a.userId], day, day, tx)).get(`${a.userId}:${day}`);
      const { place } = await this.where(tx, a.companyId, at, list?.[0]);
      const away = place === 'MEETING';
      await tx
        .update(attendanceDays)
        .set({
          checkOut: now,
          outAt: place,
          outLat: away ? at.lat : null,
          outLng: away ? at.lng : null,
          ...(away && !row.meetingLeadId ? { meetingLeadId: list![0].leadId, meetingAt: list![0].at } : {}),
          early: lateAndEarly({ dueIn: null, dueOut: row.dueOut, grace: 0 }, null, businessTime(now), false).early,
        })
        .where(eq(attendanceDays.id, row.id));
    });
    return this.today(a);
  }

  // ---------- days without a check-in ----------

  /** Everyone who was due on a day gone by and never came is absent, or excused when a client meeting covered the morning. */
  async fill(tx: Tx, companyId: string, day: string, employeeId?: string) {
    const c = await this.calendar(companyId, day, day, tx);
    const here = new Set((await tx.select({ id: attendanceDays.employeeId }).from(attendanceDays).where(and(eq(attendanceDays.companyId, companyId), eq(attendanceDays.day, day)))).map((r) => r.id));
    const missing = (await this.workers(companyId, day, day, tx, employeeId))
      // Nobody is absent on the day their file was opened or before it.
      .filter((w) => w.canCheckIn && !here.has(w.e.id) && this.hours(c, w.e, day).dueIn && businessDay(w.e.createdAt) < day);
    const meetings = await this.meetings(companyId, missing.map((w) => w.e.userId!), day, day, tx);
    const lines = missing.map((w) => {
      const h = this.hours(c, w.e, day);
      const m = this.morning(meetings.get(`${w.e.userId}:${day}`), h.dueIn);
      return { companyId, employeeId: w.e.id, day, status: m ? ('EXCUSED' as const) : ('ABSENT' as const), dueIn: h.dueIn, dueOut: h.dueOut, meetingLeadId: m?.leadId ?? null, meetingAt: m?.at ?? null };
    });
    if (lines.length) await tx.insert(attendanceDays).values(lines).onConflictDoNothing();
  }

  /** After a leave was approved, shortened or cancelled, the days it touches are worked out again. */
  async leaveChanged(tx: Tx, e: Employee, from: string, to: string) {
    const today = businessDay();
    const last = to < today ? to : today;
    if (from > last) return;
    const c = await this.calendar(e.companyId, from, last, tx);
    if (!c.rules) return;
    const rows = await tx.select().from(attendanceDays).where(and(eq(attendanceDays.employeeId, e.id), gte(attendanceDays.day, from), lte(attendanceDays.day, last)));
    for (const row of rows) {
      const h = this.hours(c, e, row.day);
      const leave = this.leaveOn(c, e.id, row.day);
      if (row.status !== 'PRESENT') {
        if (leave && leave.kind !== 'HOURS' && !row.fixId) await tx.delete(attendanceDays).where(eq(attendanceDays.id, row.id));
        continue;
      }
      const excused = !!row.meetingAt && !!h.dueIn && businessTime(row.meetingAt) <= h.dueIn;
      const sums = lateAndEarly(h, row.checkIn && businessTime(row.checkIn), row.checkOut && businessTime(row.checkOut), excused);
      await tx.update(attendanceDays).set({ dueIn: h.dueIn, dueOut: h.dueOut, ...sums }).where(eq(attendanceDays.id, row.id));
    }
    const closed = await tx.select({ day: attendanceClosed.day }).from(attendanceClosed).where(and(eq(attendanceClosed.companyId, e.companyId), gte(attendanceClosed.day, from), lte(attendanceClosed.day, last)));
    for (const { day } of closed) await this.fill(tx, e.companyId, day, e.id);
  }

  // ---------- corrections ----------

  async fixes(companyId: string, f: { employeeId?: string; from?: string; to?: string; waiting?: boolean }): Promise<AttendanceFix[]> {
    const asker = this.db.select({ id: users.id, name: users.name }).from(users).as('asker');
    const decider = this.db.select({ id: users.id, name: users.name }).from(users).as('decider');
    const rows = await this.db
      .select({ f: attendanceFixes, name: employees.name, asker: asker.name, decider: decider.name })
      .from(attendanceFixes)
      .innerJoin(employees, eq(employees.id, attendanceFixes.employeeId))
      .innerJoin(asker, eq(asker.id, attendanceFixes.askedBy))
      .leftJoin(decider, eq(decider.id, attendanceFixes.decidedBy))
      .where(
        and(
          eq(attendanceFixes.companyId, companyId),
          f.employeeId ? eq(attendanceFixes.employeeId, f.employeeId) : undefined,
          f.from ? gte(attendanceFixes.day, f.from) : undefined,
          f.to ? lte(attendanceFixes.day, f.to) : undefined,
          f.waiting ? eq(attendanceFixes.status, 'PENDING') : undefined,
        ),
      )
      .orderBy(desc(attendanceFixes.createdAt))
      .limit(STRUCTURE_MAX);
    return rows.map(({ f: x, name, asker: by, decider: judge }) => ({
      id: x.id,
      employeeId: x.employeeId,
      name,
      day: x.day,
      checkIn: x.checkIn && hhmm(x.checkIn),
      checkOut: x.checkOut && hhmm(x.checkOut),
      reason: x.reason,
      status: x.status,
      askedBy: { id: x.askedBy, name: by },
      askedAt: x.createdAt.toISOString(),
      decidedBy: x.decidedBy ? { id: x.decidedBy, name: judge ?? '' } : null,
      note: x.note,
    }));
  }

  /** Checks a correction and returns whose it is. */
  private async fixable(tx: Tx, companyId: string, employeeId: string, b: FixInput & { status: AttendanceStatus }): Promise<{ e: Employee; c: WorkCalendar }> {
    const [e] = await tx.select().from(employees).where(and(eq(employees.id, employeeId), eq(employees.companyId, companyId))).for('update');
    if (!e) throw new NotFoundException('Employee not found');
    const today = businessDay();
    const c = await this.calendar(companyId, b.day, b.day, tx);
    if (!c.rules) hrRefuse('NOT_READY');
    if (b.day > today || b.day < addDays(today, -FIX_DAYS) || b.day < c.rules.since) hrRefuse('FIX_DAY');
    if ((e.startDate && b.day < e.startDate) || (e.leftOn && b.day > e.leftOn)) hrRefuse('NOT_WORKING');
    const present = b.status === 'PRESENT';
    if (present !== !!b.checkIn || (!present && b.checkOut) || (b.checkIn && b.checkOut && b.checkOut <= b.checkIn)) hrRefuse('FIX_TIMES');
    if (b.day === today && [b.checkIn, b.checkOut].some((t) => t && t > businessTime())) hrRefuse('FIX_TIMES');
    return { e, c };
  }

  /** Writes a correction onto the day and returns what was there before. */
  private async apply(tx: Tx, c: WorkCalendar, e: Employee, b: FixInput & { status: AttendanceStatus }, fixId: string) {
    const [row] = await tx.select().from(attendanceDays).where(and(eq(attendanceDays.employeeId, e.id), eq(attendanceDays.day, b.day)));
    const h = row ? { dueIn: row.dueIn && hhmm(row.dueIn), dueOut: row.dueOut && hhmm(row.dueOut), grace: c.rules!.grace } : this.hours(c, e, b.day);
    const list = e.userId ? (await this.meetings(e.companyId, [e.userId], b.day, b.day, tx)).get(`${e.userId}:${b.day}`) : undefined;
    const morning = this.morning(list, h.dueIn);
    const at = (t: string | null) => (t ? sql`(${b.day}::date + ${t}::time) at time zone ${env().BUSINESS_TZ}` : null);
    // A time that stays the same keeps where it was made.
    const sameIn = !!row?.checkIn && businessTime(row.checkIn) === b.checkIn;
    const sameOut = !!row?.checkOut && businessTime(row.checkOut) === b.checkOut;
    const line = {
      status: b.status,
      dueIn: h.dueIn,
      dueOut: h.dueOut,
      ...lateAndEarly(h, b.checkIn, b.checkOut, !!morning),
      ...(sameIn ? {} : { checkIn: at(b.checkIn), inAt: b.checkIn ? ('HR' as const) : null, placeId: null, inLat: null, inLng: null }),
      ...(sameOut ? {} : { checkOut: at(b.checkOut), outAt: b.checkOut ? ('HR' as const) : null, outLat: null, outLng: null }),
      ...(morning ? { meetingLeadId: morning.leadId, meetingAt: morning.at } : {}),
      fixId,
    };
    if (row) await tx.update(attendanceDays).set(line).where(eq(attendanceDays.id, row.id));
    else await tx.insert(attendanceDays).values({ companyId: e.companyId, employeeId: e.id, day: b.day, ...line });
    return row ? { status: row.status, checkIn: row.checkIn && businessTime(row.checkIn), checkOut: row.checkOut && businessTime(row.checkOut) } : null;
  }

  /** The people who decide on requests: the company's HR, without whoever asked, or the CEO when there is nobody else. */
  async deciders(companyId: string, askerId: string | null): Promise<string[]> {
    const ids = (await this.org.membersByRole(companyId, ['HR'])).map((m) => m.userId).filter((id) => id !== askerId);
    return ids.length ? ids : this.org.ceoIds();
  }

  async askFix(a: CompanyActor, b: FixInput): Promise<{ id: string }> {
    const { fix, e } = await this.db.transaction(async (tx) => {
      const { e: mine } = await this.self(tx, a);
      const wanted = { ...b, status: 'PRESENT' as const };
      await this.fixable(tx, a.companyId, mine.id, wanted);
      const [waiting] = await tx
        .select({ id: attendanceFixes.id })
        .from(attendanceFixes)
        .where(and(eq(attendanceFixes.employeeId, mine.id), eq(attendanceFixes.day, b.day), eq(attendanceFixes.status, 'PENDING')));
      if (waiting) hrRefuse('FIX_WAITING');
      const [row] = await tx
        .insert(attendanceFixes)
        .values({ companyId: a.companyId, employeeId: mine.id, day: b.day, dayStatus: 'PRESENT', checkIn: b.checkIn, checkOut: b.checkOut, reason: b.reason, status: 'PENDING', askedBy: a.userId })
        .returning({ id: attendanceFixes.id });
      return { fix: row, e: mine };
    });
    await this.notify.send(await this.deciders(a.companyId, a.userId), {
      companyId: a.companyId,
      type: 'FIX_ASKED',
      title: `${e.name} asks to correct ${b.day}`,
      body: b.reason,
      data: { attendance: b.day, name: e.name, day: b.day, reason: b.reason },
    });
    return fix;
  }

  async cancelFix(a: CompanyActor, id: string) {
    const me = await this.ownId(a);
    const done = await this.db
      .update(attendanceFixes)
      .set({ status: 'CANCELLED', decidedBy: a.userId, decidedAt: new Date() })
      .where(and(eq(attendanceFixes.id, id), eq(attendanceFixes.employeeId, me), eq(attendanceFixes.status, 'PENDING')))
      .returning({ id: attendanceFixes.id });
    if (!done.length) hrRefuse('FIX_MOVED');
    return { ok: true };
  }

  async decideFix(a: CompanyActor, id: string, approve: boolean, note: string | null) {
    const { f, e } = await this.db.transaction(async (tx) => {
      const [found] = await tx.select().from(attendanceFixes).where(and(eq(attendanceFixes.id, id), eq(attendanceFixes.companyId, a.companyId))).for('update');
      if (!found) throw new NotFoundException('Request not found');
      if (found.status !== 'PENDING') hrRefuse('FIX_MOVED');
      const [who] = await tx.select().from(employees).where(eq(employees.id, found.employeeId)).for('update');
      if (who.userId === a.userId) hrRefuse('OWN_FILE');
      const wanted = { day: found.day, status: found.dayStatus, checkIn: found.checkIn && hhmm(found.checkIn), checkOut: found.checkOut && hhmm(found.checkOut), reason: found.reason };
      const was = approve ? await this.apply(tx, await this.calendar(a.companyId, found.day, found.day, tx), who, wanted, id) : null;
      await tx
        .update(attendanceFixes)
        .set({ status: approve ? 'APPROVED' : 'REJECTED', decidedBy: a.userId, decidedAt: new Date(), note, was })
        .where(eq(attendanceFixes.id, id));
      return { f: found, e: who };
    });
    await this.tell(a, e, approve ? 'FIX_APPROVED' : 'FIX_REJECTED', f.day, note);
    return { ok: true };
  }

  /** HR's own correction, which the employee hears about. */
  async fixDay(a: CompanyActor, employeeId: string, day: string, b: DayFixInput) {
    const e = await this.db.transaction(async (tx) => {
      const wanted = { ...b, day };
      const { e: who, c } = await this.fixable(tx, a.companyId, employeeId, wanted);
      if (who.userId === a.userId && !hasRole(a, 'CEO')) hrRefuse('OWN_FILE');
      const now = new Date();
      // What the employee asked for on that day is answered by this.
      await tx
        .update(attendanceFixes)
        .set({ status: 'CANCELLED', decidedBy: a.userId, decidedAt: now })
        .where(and(eq(attendanceFixes.employeeId, employeeId), eq(attendanceFixes.day, day), eq(attendanceFixes.status, 'PENDING')));
      const [fix] = await tx
        .insert(attendanceFixes)
        .values({ companyId: a.companyId, employeeId, day, dayStatus: b.status, checkIn: b.checkIn, checkOut: b.checkOut, reason: b.reason, status: 'APPROVED', askedBy: a.userId, decidedBy: a.userId, decidedAt: now })
        .returning({ id: attendanceFixes.id });
      const was = await this.apply(tx, c, who, wanted, fix.id);
      await tx.update(attendanceFixes).set({ was }).where(eq(attendanceFixes.id, fix.id));
      return who;
    });
    await this.tell(a, e, 'ATTENDANCE_CHANGED', day, b.reason);
    return { ok: true };
  }

  private async tell(a: CompanyActor, e: Employee, type: 'FIX_APPROVED' | 'FIX_REJECTED' | 'ATTENDANCE_CHANGED', day: string, reason: string | null) {
    if (!e.userId) return;
    const title = type === 'FIX_APPROVED' ? `Your correction for ${day} was approved` : type === 'FIX_REJECTED' ? `Your correction for ${day} was refused` : `HR changed your attendance on ${day}`;
    await this.notify.send([e.userId], { companyId: a.companyId, type, title, body: reason ?? '', data: { myWork: true, day, by: a.name, reason } });
  }

  // ---------- setting it up ----------

  async setup(companyId: string): Promise<AttendanceSetup> {
    const today = businessDay();
    const { rules } = await this.calendar(companyId, today, today);
    const places = await this.db.select().from(workPlaces).where(and(eq(workPlaces.companyId, companyId), isNull(workPlaces.removedAt))).orderBy(asc(workPlaces.createdAt));
    const days = await this.db.select({ day: holidays.day, name: holidays.name }).from(holidays).where(and(eq(holidays.companyId, companyId), gte(holidays.day, addDays(today, -FIX_DAYS)))).orderBy(asc(holidays.day));
    return { rules, places: places.map(({ id, name, lat, lng, radius }) => ({ id, name, lat, lng, radius })), holidays: days };
  }

  async setRules(a: CompanyActor, b: AttendanceRules) {
    if (b.endsAt <= b.startsAt) hrRefuse('HOURS');
    const [place] = await this.db.select({ id: workPlaces.id }).from(workPlaces).where(and(eq(workPlaces.companyId, a.companyId), isNull(workPlaces.removedAt))).limit(1);
    if (!place) hrRefuse('NEEDS_PLACE');
    const today = businessDay();
    const { rules: was } = await this.calendar(a.companyId, today, today);
    // The first day stays once it has come, and is never set in the past, so nobody becomes absent for days gone by.
    const since = was && was.since <= today ? was.since : b.since < today ? today : b.since;
    await this.db.insert(attendanceRules).values({ companyId: a.companyId, workDays: [...new Set(b.workDays)].sort(), startsAt: b.startsAt, endsAt: b.endsAt, grace: b.grace, since, setBy: a.userId });
    return this.setup(a.companyId);
  }

  async addPlace(a: CompanyActor, b: WorkPlaceInput) {
    await this.db.insert(workPlaces).values({ ...b, companyId: a.companyId });
    return this.setup(a.companyId);
  }

  async removePlace(a: CompanyActor, id: string) {
    await this.db.transaction(async (tx) => {
      const open = await tx.select({ id: workPlaces.id }).from(workPlaces).where(and(eq(workPlaces.companyId, a.companyId), isNull(workPlaces.removedAt))).for('update');
      if (!open.some((p) => p.id === id)) throw new NotFoundException('Office not found');
      const { rules } = await this.calendar(a.companyId, businessDay(), businessDay(), tx);
      if (rules && open.length === 1) hrRefuse('NEEDS_PLACE');
      await tx.update(workPlaces).set({ removedAt: new Date() }).where(eq(workPlaces.id, id));
    });
    return this.setup(a.companyId);
  }

  /** A day off for everyone. For a day that has passed, or today, nobody stays absent or late. */
  async addHoliday(a: CompanyActor, day: string, name: string) {
    if (day < addDays(businessDay(), -FIX_DAYS)) hrRefuse('FIX_DAY');
    await this.db.transaction(async (tx) => {
      const added = await tx.insert(holidays).values({ companyId: a.companyId, day, name, addedBy: a.userId }).onConflictDoNothing().returning({ day: holidays.day });
      if (!added.length) hrRefuse('HOLIDAY_TAKEN');
      const that = and(eq(attendanceDays.companyId, a.companyId), eq(attendanceDays.day, day));
      await tx.delete(attendanceDays).where(and(that, ne(attendanceDays.status, 'PRESENT'), isNull(attendanceDays.fixId)));
      await tx.update(attendanceDays).set({ dueIn: null, dueOut: null, late: 0, early: 0 }).where(that);
    });
    return this.setup(a.companyId);
  }

  async removeHoliday(a: CompanyActor, day: string) {
    if (day <= businessDay()) hrRefuse('FIX_DAY');
    await this.db.delete(holidays).where(and(eq(holidays.companyId, a.companyId), eq(holidays.day, day)));
    return this.setup(a.companyId);
  }

  async setHours(a: CompanyActor, employeeId: string, b: OwnHours) {
    if (!b.startsAt !== !b.endsAt || (b.startsAt && b.endsAt && b.endsAt <= b.startsAt)) hrRefuse('HOURS');
    await this.db.transaction(async (tx) => {
      const [e] = await tx.select().from(employees).where(and(eq(employees.id, employeeId), eq(employees.companyId, a.companyId))).for('update');
      if (!e) throw new NotFoundException('Employee not found');
      if (e.userId === a.userId && !hasRole(a, 'CEO')) hrRefuse('OWN_FILE');
      if ((e.startsAt && hhmm(e.startsAt)) === b.startsAt && (e.endsAt && hhmm(e.endsAt)) === b.endsAt && e.checksIn === b.checksIn) return;
      await tx.update(employees).set(b).where(eq(employees.id, employeeId));
      await tx.insert(employeeEvents).values({ companyId: a.companyId, employeeId, type: 'HOURS_CHANGED', actorId: a.userId, data: { hours: b.startsAt && `${b.startsAt} – ${b.endsAt}`, checksIn: b.checksIn } });
    });
    return { ok: true };
  }
}

/** Roles that see the attendance board. Managers see their own people. */
export const BOARD_ROLES: Role[] = ['HR', 'GM', 'DIRECTOR', 'SALES_MANAGER', 'TEAM_LEADER'];

export function sumsOf(rows: Array<Pick<DayRow, 'status' | 'late' | 'early'>>): Omit<AttendanceSums, 'leave'> {
  const n = (f: (r: (typeof rows)[number]) => number) => rows.reduce((s, r) => s + f(r), 0);
  return {
    present: n((r) => (r.status === 'ABSENT' ? 0 : 1)),
    absent: n((r) => (r.status === 'ABSENT' ? 1 : 0)),
    lateDays: n((r) => (r.late > 0 ? 1 : 0)),
    lateMinutes: n((r) => r.late),
    earlyMinutes: n((r) => r.early),
  };
}

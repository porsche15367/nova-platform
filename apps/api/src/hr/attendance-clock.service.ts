import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq } from 'drizzle-orm';
import { minutesOf } from '@nova/shared';
import { addDays, businessDay, businessTime } from '../common/time';
import { DB } from '../common/tokens';
import type { Db } from '../database/db';
import { attendanceClosed, attendanceDays, attendanceRules, attendanceTold } from '../database/schema';
import { NotificationsService } from '../notifications/notifications.service';
import { AttendanceService } from './attendance.service';

/** Days left open while the worker was down are still closed this far back. */
const CLOSE_BACK = 31;
/** A reminder that is later than this is no longer sent. */
const REMIND_FOR = 120;
/** How long after the end of work someone is asked whether they forgot to check out. */
const OUT_AFTER = 30;

/** Writes down who was absent once a day is over, and reminds people who forgot to check in or out. */
@Injectable()
export class AttendanceClock {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly attendance: AttendanceService,
    private readonly notify: NotificationsService,
  ) {}

  async sweep(now = new Date()) {
    const companies = await this.db
      .selectDistinctOn([attendanceRules.companyId], { companyId: attendanceRules.companyId, since: attendanceRules.since })
      .from(attendanceRules)
      .orderBy(attendanceRules.companyId, desc(attendanceRules.id));
    for (const c of companies) {
      await this.close(c.companyId, c.since, businessDay(now));
      await this.remind(c.companyId, now);
    }
  }

  private async close(companyId: string, since: string, today: string) {
    const [last] = await this.db.select({ day: attendanceClosed.day }).from(attendanceClosed).where(eq(attendanceClosed.companyId, companyId)).orderBy(desc(attendanceClosed.day)).limit(1);
    const start = [since, addDays(today, -CLOSE_BACK), last ? addDays(last.day, 1) : since].sort().at(-1)!;
    for (let day = start; day < today; day = addDays(day, 1)) await this.closeDay(companyId, day);
  }

  /** Everyone who was due and never came is absent, or excused when a client meeting covered the morning. */
  private async closeDay(companyId: string, day: string) {
    await this.db.transaction(async (tx) => {
      // The claim keeps two workers from closing the same day.
      const claimed = await tx.insert(attendanceClosed).values({ companyId, day }).onConflictDoNothing().returning({ day: attendanceClosed.day });
      if (!claimed.length) return;
      const c = await this.attendance.calendar(companyId, day, day, tx);
      const here = new Set((await tx.select({ id: attendanceDays.employeeId }).from(attendanceDays).where(and(eq(attendanceDays.companyId, companyId), eq(attendanceDays.day, day)))).map((r) => r.id));
      const missing = (await this.attendance.workers(companyId, day, day, tx))
        .filter((w) => w.canCheckIn && !here.has(w.e.id) && this.attendance.hours(c, w.e, day).dueIn)
        // Nobody is absent on the day their file was opened or before it.
        .filter((w) => businessDay(w.e.createdAt) < day);
      const meetings = await this.attendance.meetings(companyId, missing.map((w) => w.e.userId!), day, day, tx);
      const lines = missing.map((w) => {
        const h = this.attendance.hours(c, w.e, day);
        const m = this.attendance.morning(meetings.get(`${w.e.userId}:${day}`), h.dueIn);
        return { companyId, employeeId: w.e.id, day, status: m ? ('EXCUSED' as const) : ('ABSENT' as const), dueIn: h.dueIn, dueOut: h.dueOut, meetingLeadId: m?.leadId ?? null, meetingAt: m?.at ?? null };
      });
      if (lines.length) await tx.insert(attendanceDays).values(lines).onConflictDoNothing();
    });
  }

  private async remind(companyId: string, now: Date) {
    const day = businessDay(now);
    const c = await this.attendance.calendar(companyId, day, day);
    if (!c.rules || day < c.rules.since) return;
    const minute = minutesOf(businessTime(now));
    const due = (at: number) => minute >= at && minute < at + REMIND_FOR;
    const workers = (await this.attendance.workers(companyId, day, day)).filter((w) => w.canCheckIn && w.e.userId);
    const rows = new Map((await this.db.select().from(attendanceDays).where(and(eq(attendanceDays.companyId, companyId), eq(attendanceDays.day, day)))).map((r) => [r.employeeId, r]));
    const late = workers.filter((w) => {
      const h = this.attendance.hours(c, w.e, day);
      return !rows.has(w.e.id) && h.dueIn && due(minutesOf(h.dueIn) + h.grace);
    });
    const meetings = await this.attendance.meetings(companyId, late.map((w) => w.e.userId!), day, day);
    const forgotIn = late.filter((w) => !this.attendance.morning(meetings.get(`${w.e.userId}:${day}`), this.attendance.hours(c, w.e, day).dueIn));
    const forgotOut = workers.filter((w) => {
      const r = rows.get(w.e.id);
      return r?.checkIn && !r.checkOut && r.dueOut && due(minutesOf(r.dueOut) + OUT_AFTER);
    });
    for (const [kind, list] of [['IN', forgotIn], ['OUT', forgotOut]] as const) {
      if (!list.length) continue;
      const told = await this.db
        .insert(attendanceTold)
        .values(list.map((w) => ({ employeeId: w.e.id, day, kind })))
        .onConflictDoNothing()
        .returning({ id: attendanceTold.employeeId });
      const ids = new Set(told.map((t) => t.id));
      await this.notify.send(list.filter((w) => ids.has(w.e.id)).map((w) => w.e.userId!), {
        companyId,
        type: kind === 'IN' ? 'CHECK_IN_REMINDER' : 'CHECK_OUT_REMINDER',
        title: kind === 'IN' ? 'You have not checked in yet' : 'You have not checked out',
        body: kind === 'IN' ? 'Check in when you are inside the office.' : 'Check out before you leave the office.',
        data: { myWork: true, day },
      });
    }
  }
}

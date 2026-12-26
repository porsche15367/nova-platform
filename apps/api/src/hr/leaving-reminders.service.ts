import { Inject, Injectable } from '@nestjs/common';
import { and, eq, isNull, lt, lte, sql } from 'drizzle-orm';
import { LEAVING_LAW, REMIND_HOUR, type NotificationItem } from '@nova/shared';
import { addDays, businessDay, businessTime } from '../common/time';
import { DB } from '../common/tokens';
import type { Db } from '../database/db';
import { employeeEvents, employeeLeavings, employees } from '../database/schema';
import { NotificationsService } from '../notifications/notifications.service';
import { OrgService } from '../org/org.service';
import { managerOf } from './manager';

type Employee = typeof employees.$inferSelect;
type Row = typeof employeeLeavings.$inferSelect;

/** Tells everyone concerned that someone is leaving, accepts a resignation nobody answered in time, and reminds on the last day. */
@Injectable()
export class LeavingReminders {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly org: OrgService,
    private readonly notify: NotificationsService,
  ) {}

  /** The company's HR, or the CEO when there is nobody else in HR. */
  async hr(companyId: string, except?: string | null): Promise<string[]> {
    const ids = (await this.org.membersByRole(companyId, ['HR'])).map((m) => m.userId).filter((id) => id !== except);
    return ids.length ? ids : this.org.ceoIds();
  }

  async tell(companyId: string, ids: Array<string | null>, except: string | null, type: NotificationItem['type'], title: string, body: string, data: Record<string, unknown>) {
    const to = [...new Set(ids)].filter((id): id is string => !!id && id !== except);
    if (to.length) await this.notify.send(to, { companyId, type, title, body, data });
  }

  async concerned(e: Employee): Promise<string[]> {
    const others = (await this.org.membersByRole(e.companyId, ['GM', 'ADMIN', 'FINANCE'])).map((m) => m.userId);
    return [await managerOf(this.db, this.org, e.companyId, e.userId), ...others, ...(await this.org.ceoIds())].filter((id) => id !== e.userId);
  }

  /** The last day is fixed: the CEO knows, their manager plans for it, whoever manages logins turns theirs off, and the accountant settles their cash. */
  async announce(e: Employee, day: string, by: string | null, told: string[] = []) {
    await this.tell(e.companyId, (await this.concerned(e)).filter((id) => !told.includes(id)), by, 'LEAVING_SET', `${e.name} is leaving`, `Their last day is ${day}.`, { employeeId: e.id, name: e.name, day });
  }

  async sweep(now = new Date()) {
    const today = businessDay(now);
    const late = await this.db
      .update(employeeLeavings)
      .set({ status: 'ACCEPTED', decidedAt: now })
      .where(and(eq(employeeLeavings.status, 'ASKED'), lt(sql`(${employeeLeavings.createdAt} at time zone 'Africa/Cairo')::date`, sql`${addDays(today, -LEAVING_LAW.answerDays)}::date`)))
      .returning();
    for (const l of late) {
      const e = await this.employee(l);
      await this.db.insert(employeeEvents).values({ companyId: l.companyId, employeeId: e.id, type: 'LEAVING_ACCEPTED', data: { day: l.lastDay } });
      await this.tell(l.companyId, [e.userId], null, 'RESIGNATION_ACCEPTED', 'Your resignation is accepted', `Your last day is ${l.lastDay}.`, { myWork: true, day: l.lastDay });
      const hr = await this.hr(l.companyId, e.userId);
      await this.tell(l.companyId, hr, null, 'LEAVING_SET', `${e.name} is leaving`, `Nobody answered in ${LEAVING_LAW.answerDays} days, so it counts as accepted.`, { employeeId: e.id, name: e.name, day: l.lastDay });
      await this.announce(e, l.lastDay, null, hr);
    }
    if (Number(businessTime(now).slice(0, 2)) < REMIND_HOUR) return;
    const due = await this.db
      .update(employeeLeavings)
      .set({ remindedAt: now })
      .where(and(eq(employeeLeavings.status, 'ACCEPTED'), isNull(employeeLeavings.remindedAt), lte(employeeLeavings.lastDay, today)))
      .returning();
    for (const l of due) {
      const e = await this.employee(l);
      const logins = (await this.org.membersByRole(l.companyId, ['GM', 'ADMIN'])).map((m) => m.userId);
      const facts = { name: e.name, day: l.lastDay };
      const hr = await this.hr(l.companyId, e.userId);
      await this.tell(l.companyId, hr, e.userId, 'LEAVING_DUE', `Last day of ${e.name}`, 'Take back what they hold and close their file.', { ...facts, employeeId: e.id });
      await this.tell(l.companyId, logins.filter((id) => !hr.includes(id)), e.userId, 'LEAVING_DUE', `Last day of ${e.name}`, 'Turn off their login and hand over their clients.', facts);
    }
  }

  private async employee(l: Row): Promise<Employee> {
    const [e] = await this.db.select().from(employees).where(eq(employees.id, l.employeeId));
    return e;
  }
}

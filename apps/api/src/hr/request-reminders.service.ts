import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { REMIND_HOUR } from '@nova/shared';
import { businessDay, businessTime } from '../common/time';
import { DB } from '../common/tokens';
import type { Db } from '../database/db';
import { NotificationsService } from '../notifications/notifications.service';
import { OrgService } from '../org/org.service';

/** Days a request may wait before whoever answers it is reminded, and before it also goes to the level above. */
const REMIND_AFTER = 2;
const RAISE_AFTER = 4;

/** Someone's request is never left without an answer: time off, a correction of their attendance, or an advance. */
@Injectable()
export class RequestReminders {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly org: OrgService,
    private readonly notify: NotificationsService,
  ) {}

  async sweep(now = new Date()) {
    if (Number(businessTime(now).slice(0, 2)) < REMIND_HOUR) return;
    const today = businessDay(now);
    const cairo = (at: string) => sql.raw(`(${at} at time zone 'Africa/Cairo')::date`);
    // One statement finds and claims them, so two workers never remind twice.
    const { rows } = await this.db.execute(sql`
      with waiting as (
        select r.id, 'LEAVE' as kind, ${cairo("case when r.status = 'HR' then coalesce(r.manager_said_at, r.created_at) else r.created_at end")} as day, r.employee_id, case when r.status = 'MANAGER' then r.manager_id end as manager_id, null::date as about
          from leave_requests r where r.status in ('MANAGER', 'HR')
        union all select f.id, 'FIX', ${cairo('f.created_at')}, f.employee_id, null, f.day from attendance_fixes f where f.status = 'PENDING'
        union all select v.id, 'ADVANCE', ${cairo('v.created_at')}, v.employee_id, null, null from employee_advances v where v.status = 'ASKED'
      ), told as (
        insert into employee_reminders (subject_id, kind, day, on_day, sent_at)
        select id, kind, day, day <= ${today}::date - ${RAISE_AFTER}::int, ${now.toISOString()}::timestamptz from waiting where day <= ${today}::date - ${REMIND_AFTER}::int
        on conflict do nothing returning subject_id, kind, on_day
      )
      select w.kind, w.day::text as day, w.about::text as about, w.manager_id, t.on_day as raised, e.company_id, e.user_id, e.name
        from told t join waiting w on w.id = t.subject_id and w.kind = t.kind join employees e on e.id = w.employee_id`);
    for (const r of rows) {
      const companyId = r.company_id as string;
      const hr = await this.org.desk(companyId, 'HR', r.user_id as string | null);
      const asked = r.manager_id ? [r.manager_id as string] : hr;
      const above = r.manager_id ? hr : await this.org.ceoIds();
      await this.notify.send([...asked, ...(r.raised ? above : [])], {
        companyId,
        type: 'REQUEST_WAITING',
        title: `A request of ${r.name} is still waiting`,
        body: `It was asked for on ${r.day} and nobody has answered yet.`,
        data: { name: r.name, day: r.day, request: r.kind, ...(r.kind === 'LEAVE' ? { leave: true } : {}), ...(r.about ? { attendance: r.about } : {}) },
      });
    }
  }
}

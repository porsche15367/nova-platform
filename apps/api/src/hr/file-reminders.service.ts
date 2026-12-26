import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { PAPER_AHEAD_DAYS, REMIND_HOUR, type EmployeePaper, type NotificationItem } from '@nova/shared';
import { businessDay } from '../common/time';
import { DB } from '../common/tokens';
import { env } from '../config/env';
import type { Db } from '../database/db';
import { NotificationsService } from '../notifications/notifications.service';
import { OrgService } from '../org/org.service';

const TYPES: Record<'CONTRACT' | 'TRIAL' | 'PAPER', NotificationItem['type']> = { CONTRACT: 'CONTRACT_ENDING', TRIAL: 'TRIAL_ENDING', PAPER: 'PAPER_ENDING' };
/** A date found this long after it passed is old news. */
const LATE_DAYS = 7;

/** Tells HR when a contract, a trial period or a paper is about to end, and again on its last day. */
@Injectable()
export class FileReminders {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly org: OrgService,
    private readonly notify: NotificationsService,
  ) {}

  async sweep(now = new Date()) {
    const today = businessDay(now);
    const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: env().BUSINESS_TZ, hour: '2-digit', hourCycle: 'h23' }).format(now));
    if (hour < REMIND_HOUR) return;
    // One statement finds and claims them, so two workers never tell the same thing twice.
    const { rows } = await this.db.execute(sql`
      with due as (
        select e.id as subject_id, 'CONTRACT' as kind, e.contract_end as day, null as paper, e.id as employee_id from employees e where e.left_on is null and e.contract_end is not null
        union all select e.id, 'TRIAL', e.trial_end, null, e.id from employees e where e.left_on is null and e.trial_end is not null
        union all select d.id, 'PAPER', d.expires_on, d.kind, e.id from employee_documents d join employees e on e.id = d.employee_id where e.left_on is null and d.removed_at is null and d.expires_on is not null
      ), told as (
        insert into employee_reminders (subject_id, kind, day, on_day, sent_at)
        select subject_id, kind, day, day <= ${today}::date, ${now.toISOString()}::timestamptz from due
         where day between ${today}::date - ${LATE_DAYS}::int and ${today}::date + ${PAPER_AHEAD_DAYS}::int
        on conflict do nothing returning subject_id, kind, day
      )
      select t.kind, t.day::text as day, d.paper, e.id, e.name, e.company_id from told t join due d using (subject_id, kind, day) join employees e on e.id = d.employee_id`);
    const people = new Map<string, string[]>();
    for (const r of rows) {
      const companyId = r.company_id as string;
      if (!people.has(companyId)) people.set(companyId, await this.hr(companyId));
      const kind = r.kind as keyof typeof TYPES;
      await this.notify.send(people.get(companyId)!, {
        companyId,
        type: TYPES[kind],
        title: `${kind === 'CONTRACT' ? 'Contract' : kind === 'TRIAL' ? 'Trial period' : 'Paper'} of ${r.name} ends`,
        body: `On ${r.day}.`,
        data: { employeeId: r.id, name: r.name, day: r.day, paper: r.paper as EmployeePaper | null },
      });
    }
  }

  /** The company's HR, or the CEO until someone has that role. */
  private async hr(companyId: string): Promise<string[]> {
    const ids = (await this.org.membersByRole(companyId, ['HR'])).map((m) => m.userId);
    return ids.length ? ids : this.org.ceoIds();
  }
}

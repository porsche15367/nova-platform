import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { LATE_AFTER_DAYS, REMIND_HOUR } from '@nova/shared';
import { addDays, businessDay } from '../common/time';
import { DB } from '../common/tokens';
import { env } from '../config/env';
import type { Db } from '../database/db';
import { dealCollections } from '../database/schema';
import { NotificationsService } from '../notifications/notifications.service';
import { OrgService } from '../org/org.service';
import { openDeals } from './open-deals';

/** More than this many at once arrive as one alert that opens the list. */
const ONE_BY_ONE = 3;

/**
 * Rings for the accountant when an installment is due, or at the time they asked for, and again every morning until it is
 * handled. Runs in the worker's minute sweep; what is due comes from the data, so there is no queue of old reminders.
 */
@Injectable()
export class CollectionReminders {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly org: OrgService,
    private readonly notify: NotificationsService,
  ) {}

  async sweep(now = new Date()) {
    const { rows } = await this.db.execute(sql`with d as (${openDeals()} and d.finance_status in ('SENT_TO_FINANCE', 'IN_REVIEW')
        and exists (select 1 from companies co where co.id = d.company_id and 'finance' = any (co.modules))),
      t as (select (${businessDay(now)}::date + make_time(${REMIND_HOUR}, 0, 0)) at time zone ${env().BUSINESS_TZ} as today_at)
      select d.*, cl.name as client_name, w.due_since from d cross join t join clients cl on cl.id = d.client_id
        cross join lateral (select greatest(d.ring_at, case when today_at <= ${now.toISOString()}::timestamptz then today_at else today_at - interval '1 day' end)::text as due_since) w
      where d.open and d.due_date is not null and d.ring_at <= ${now.toISOString()}::timestamptz
        and coalesce(d.last_sent_at, '-infinity') < w.due_since::timestamptz
      order by d.due_date limit 500`);
    const byCompany = new Map<string, typeof rows>();
    for (const r of rows) byCompany.set(r['company_id'] as string, [...(byCompany.get(r['company_id'] as string) ?? []), r]);
    for (const [companyId, list] of byCompany) await this.ring(companyId, list, now);
    await this.tellSalesmen(now);
  }

  private async ring(companyId: string, due: Array<Record<string, unknown>>, now: Date) {
    // Claim each one: another worker that got here first has already moved lastSentAt past this reminder.
    const list: typeof due = [];
    for (const r of due) {
      const [mine] = await this.db
        .insert(dealCollections)
        .values({ dealId: r['deal_id'] as string, companyId, lastSentAt: now })
        .onConflictDoUpdate({ target: dealCollections.dealId, set: { lastSentAt: now }, setWhere: sql`coalesce(${dealCollections.lastSentAt}, '-infinity') < ${r['due_since']}::timestamptz` })
        .returning({ id: dealCollections.dealId });
      if (mine) list.push(r);
    }
    if (!list.length) return;
    const to = await this.org.desk(companyId, 'FINANCE');
    if (list.length > ONE_BY_ONE) {
      await this.notify.send(to, { companyId, type: 'COLLECT_MANY', title: `${list.length} client payments to follow up`, body: 'Ask the developers whether they were paid.', data: { n: list.length } });
      return;
    }
    for (const r of list) {
      const client = r['client_name'] as string;
      await this.notify.send(to, {
        companyId,
        type: 'COLLECT_DUE',
        title: `Has ${client} paid the developer?`,
        body: `Unit ${r['unit']}, due ${r['due_date']}.`,
        data: { client, code: r['unit'], amount: Number(r['due_amount']), day: r['due_date'], dealId: r['deal_id'] },
      });
    }
  }

  /** A week after the due date, whoever has the client hears once that they are late: the salesman, or someone above them if they left. No commission is mentioned. */
  private async tellSalesmen(now: Date) {
    const limit = addDays(businessDay(now), -LATE_AFTER_DAYS);
    const { rows } = await this.db.execute(sql`with d as (${openDeals()} and d.finance_status in ('SENT_TO_FINANCE', 'IN_REVIEW')
        and exists (select 1 from companies co where co.id = d.company_id and 'finance' = any (co.modules)))
      select d.*, cl.name as client_name, case when l.stage = 'SALESMAN' then l.holder_user_id end as holder_id, l.team_leader_id, l.sales_manager_id
        from d join clients cl on cl.id = d.client_id join leads l on l.id = d.lead_id
      where d.open and d.plan_status = 'CHECKED' and d.due_date::date <= ${limit}::date and d.late_told_due is distinct from d.due_date::date limit 500`);
    for (const r of rows) {
      const lateToldDue = r['due_date'] as string;
      const companyId = r['company_id'] as string;
      const [mine] = await this.db
        .insert(dealCollections)
        .values({ dealId: r['deal_id'] as string, companyId, lateToldDue })
        .onConflictDoUpdate({ target: dealCollections.dealId, set: { lateToldDue }, setWhere: sql`${dealCollections.lateToldDue} is distinct from ${lateToldDue}::date` })
        .returning({ id: dealCollections.dealId });
      if (!mine) continue;
      const line = [r['holder_id'], r['salesman_id'], r['team_leader_id'], r['sales_manager_id']].filter((x): x is string => !!x);
      const here = await this.org.working(companyId, line);
      const who = line.find((id) => here.has(id));
      await this.notify.send(who ? [who] : await this.org.desk(companyId, 'GM'), {
        companyId,
        type: 'CLIENT_LATE',
        title: `${r['client_name']} is late paying the developer`,
        body: `Unit ${r['unit']}, due ${lateToldDue}. Please follow up with them.`,
        leadId: r['lead_id'] as string,
        data: { client: r['client_name'], code: r['unit'], day: lateToldDue, dealId: r['deal_id'] },
      });
    }
  }
}

import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { fmtEgp, REMIND_HOUR, type ChequeDirection } from '@nova/shared';
import { businessDay } from '../common/time';
import { DB } from '../common/tokens';
import { env } from '../config/env';
import type { Db } from '../database/db';
import { NotificationsService } from '../notifications/notifications.service';
import { OrgService } from '../org/org.service';

/** More than this many at once arrive as one alert that opens the list. */
const ONE_BY_ONE = 3;

/**
 * Rings for the accountant on the day a cheque is due, or at the time they asked for, and again every morning until they say
 * whether it cleared. Runs in the worker's minute sweep.
 */
@Injectable()
export class ChequeReminders {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly org: OrgService,
    private readonly notify: NotificationsService,
  ) {}

  async sweep(now = new Date()) {
    const at = now.toISOString();
    // One statement finds and claims them, so two workers never ring for the same one.
    const { rows } = await this.db.execute(sql`
      with t as (select (${businessDay(now)}::date + make_time(${REMIND_HOUR}, 0, 0)) at time zone ${env().BUSINESS_TZ} as today_at),
      w as (
        select c.id, coalesce(c.remind_at, (c.due_date + make_time(${REMIND_HOUR}, 0, 0)) at time zone ${env().BUSINESS_TZ}) as ring_at,
               case when t.today_at <= ${at}::timestamptz then t.today_at else t.today_at - interval '1 day' end as morning
          from finance_cheques c cross join t where c.status = 'WAITING')
      update finance_cheques c set last_sent_at = ${at}::timestamptz from w
       where w.id = c.id and c.status = 'WAITING' and w.ring_at <= ${at}::timestamptz and coalesce(c.last_sent_at, '-infinity') < greatest(w.ring_at, w.morning)
      returning c.id, c.company_id, c.direction, c.number, c.party, c.amount, c.due_date::text as due_date`);
    const byCompany = new Map<string, typeof rows>();
    for (const r of rows) byCompany.set(r['company_id'] as string, [...(byCompany.get(r['company_id'] as string) ?? []), r]);
    for (const [companyId, list] of byCompany) await this.ring(companyId, list);
  }

  private async ring(companyId: string, list: Array<Record<string, unknown>>) {
    const to = (await this.org.membersByRole(companyId, ['FINANCE'])).map((m) => m.userId);
    if (list.length > ONE_BY_ONE) {
      await this.notify.send(to, { companyId, type: 'CHEQUE_MANY', title: `${list.length} cheques are due`, body: 'Check with the bank whether they cleared.', data: { n: list.length } });
      return;
    }
    for (const r of list) {
      const direction = r['direction'] as ChequeDirection;
      await this.notify.send(to, {
        companyId,
        type: direction === 'IN' ? 'CHEQUE_IN_DUE' : 'CHEQUE_OUT_DUE',
        title: `Has cheque ${r['number']} cleared?`,
        body: `${direction === 'IN' ? 'From' : 'To'} ${r['party']}, EGP ${fmtEgp(Number(r['amount']))}.`,
        data: { chequeId: r['id'], code: r['number'], payee: r['party'], amount: Number(r['amount']), day: r['due_date'] },
      });
    }
  }
}

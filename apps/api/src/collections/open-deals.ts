import { sql, type SQL } from 'drizzle-orm';
import { FOLLOW_DEFAULT, REMIND_HOUR } from '@nova/shared';
import { env } from '../config/env';

/**
 * Every done deal with where its collection stands, worked out from the plan in force and the payments recorded:
 * price, paid, the first installment not fully paid, and when its reminder is (the accountant's own, or 10:00 on its day).
 * Use as `with d as (${openDeals}) select ... from d`. A collected or cancelled deal has open = false.
 */
export const openDeals: () => SQL = () => sql`
  select d.id as deal_id, d.company_id, d.client_id, d.salesman_id, d.lead_id, d.unit, d.project, d.developer, d.created_at,
    d.plan_status, d.value * 100 as price, p.id as plan_id, pay.paid, nx.due_date::text as due_date, nx.cum - pay.paid as due_amount,
    coalesce(c.follow_percent, ${FOLLOW_DEFAULT}) as follow_percent,
    d.finance_status in ('SENT_TO_FINANCE', 'IN_REVIEW') and pay.paid * 10000 < d.value * 100 * coalesce(c.follow_percent, ${FOLLOW_DEFAULT}) as open,
    case when c.remind_due = nx.due_date then c.remind_at end as remind_at,
    case when c.remind_due = nx.due_date then c.remind_reason end as remind_reason,
    coalesce(case when c.remind_due = nx.due_date then c.remind_at end, (nx.due_date + make_time(${REMIND_HOUR}, 0, 0)) at time zone ${env().BUSINESS_TZ}) as ring_at,
    c.last_sent_at, c.late_told_due
  from deals d
  left join lateral (select id from deal_payment_plans where deal_id = d.id order by version desc limit 1) p on true
  left join deal_collections c on c.deal_id = d.id
  cross join lateral (select coalesce(sum(amount), 0)::bigint as paid from client_payments where deal_id = d.id and removed_at is null) pay
  left join lateral (
    select due_date, cum from (
      select i.due_date, i.position, sum(i.amount) over (order by i.position)::bigint as cum from deal_installments i where i.plan_id = p.id
    ) x where cum > pay.paid order by position limit 1
  ) nx on true
  where d.kind = 'DONE_DEAL'`;

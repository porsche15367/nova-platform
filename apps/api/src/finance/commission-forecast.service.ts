import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import { fmtEgp, LATE_AFTER_DAYS, REMIND_HOUR, REMIND_MAX_MS, type DealCommission, type ExpectedCommission, type ExpectedFilter, type ExpectedRow } from '@nova/shared';
import type { CompanyActor } from '../auth/decorators';
import { businessDay } from '../common/time';
import { DB } from '../common/tokens';
import { env } from '../config/env';
import type { Db } from '../database/db';
import { commissionReminders } from '../database/schema';
import { NotificationsService } from '../notifications/notifications.service';
import { OrgService } from '../org/org.service';
import { BooksService } from './books.service';
import { COLUMNS, CommissionsService, PARTS, toPart, VIEWS } from './commissions.service';
import { refuse } from './finance.errors';

const LISTED = 200;
const tz = () => env().BUSINESS_TZ;

/**
 * Every part still to come, with the day its money should reach Nova and the month that puts it in.
 * Owed: the day the developer must pay, or the later day the accountant set. Reached but not recorded: from the day the client
 * reached it. Not reached: from the installment that reaches it, or the later day the accountant set for the client.
 * A day that has passed with no new one is LATE, and so is a client a week behind. No installment reaches it: NO_PLAN.
 */
const expected = (companyId: string): SQL => sql`
  with p as (${PARTS} where not c.dropped and c.company_id = ${companyId}),
  dated as (
    select p.*, d.team_id, u.name as team, un.due_date as client_due,
      p.earned_on is null and not p.reached and d.plan_status <> 'CHECKED' as unchecked,
      case when p.earned_on is not null then greatest(p.due_date, (p.remind_at at time zone ${tz()})::date)
           when p.reached then coalesce(p.reached_on::date, pl.contract_date, (d.created_at at time zone ${tz()})::date) + p.days
           else un.day + p.days end as day,
      case when p.earned_on is null and not p.reached then un.day <= ${businessDay()}::date - ${LATE_AFTER_DAYS}::int end as client_late
    from p join deals d on d.id = p.deal_id left join org_units u on u.id = d.team_id
    left join lateral (select id, contract_date from deal_payment_plans where deal_id = d.id order by version desc limit 1) pl on true
    left join lateral (
      select i.due_date, greatest(i.due_date, (c.remind_at at time zone ${tz()})::date) as day
        from (select due_date, position, sum(amount) over (order by position) as cum from deal_installments where plan_id = pl.id) i
        left join deal_collections c on c.deal_id = d.id and c.remind_due = (
          select n.due_date from (select due_date, position, sum(amount) over (order by position) as cum from deal_installments where plan_id = pl.id) n
           where n.cum > (select coalesce(sum(amount), 0) from client_payments where deal_id = d.id and removed_at is null) order by n.position limit 1)
       where i.cum * 10000 >= p.price * p.client_percent order by i.position limit 1) un on true
    where ${VIEWS.OWED} or (p.earned_on is null and not p.cancelled)),
  x as (select dated.*, case when day is null then 'NO_PLAN' when day < ${businessDay()}::date or client_late then 'LATE' else to_char(day, 'YYYY-MM') end as bucket, case when earned_on is null then amount + round(amount::numeric * coalesce(tax_rate(company_id, 'VAT', ${businessDay()}::date), 0) / 10000)::bigint else total - received end as due from dated)`;

const wanted = (f: ExpectedFilter) => sql`${f.developer ? sql`lower(x.developer) = ${f.developer.trim().toLowerCase()}` : sql`true`} and ${f.project ? sql`lower(trim(x.project)) = ${f.project.trim().toLowerCase()}` : sql`true`} and ${f.teamId ? sql`x.team_id = ${f.teamId}` : sql`true`}`;

/** When commission should reach Nova, month by month. A forecast: it makes no entries. */
@Injectable()
export class CommissionForecast {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly books: BooksService,
    private readonly commissions: CommissionsService,
  ) {}

  async months(a: CompanyActor, f: ExpectedFilter): Promise<ExpectedCommission> {
    const { rows } = await this.db.execute(sql`${expected(a.companyId)}
      select (select coalesce(jsonb_agg(b order by b.bucket), '[]') from (
                select bucket, sum(due) as expected, coalesce(sum(due) filter (where earned_on is not null), 0) as owed, coalesce(sum(due) filter (where unchecked), 0) as unchecked, count(*) as parts
                  from x where ${wanted(f)} group by bucket) b) as buckets,
             (select coalesce(jsonb_agg(n order by lower(n)), '[]') from (select min(developer) as n from x where developer is not null group by lower(developer)) q) as developers,
             (select coalesce(jsonb_agg(n order by lower(n)), '[]') from (select min(trim(project)) as n from x where trim(project) <> '' group by lower(trim(project))) q) as projects,
             (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name) order by name), '[]') from (select distinct team_id as id, team as name from x where team_id is not null) q) as teams`);
    return rows[0] as unknown as ExpectedCommission;
  }

  /** The parts behind one month, the soonest first. */
  async parts(a: CompanyActor, bucket: string, f: ExpectedFilter): Promise<ExpectedRow[]> {
    const { rows } = await this.db.execute(sql`${expected(a.companyId)}
      select x.*, ${COLUMNS(sql`x`)}, x.day::text as day, x.client_due::text as client_due from x where x.bucket = ${bucket} and ${wanted(f)} order by x.day nulls last, x.deal_id, x.position limit ${LISTED}`);
    return rows.map((r) => ({
      dealId: r.deal_id as string,
      clientName: r.client_name as string,
      unit: r.unit as string,
      project: r.project as string | null,
      developer: r.developer as string | null,
      part: toPart(r),
      day: r.day as string | null,
      clientDue: r.client_due as string | null,
      unchecked: r.unchecked as boolean,
    }));
  }

  /** The developer hasn't paid yet: ask again then. The due date stays, so it still shows how late it is. */
  async remind(a: CompanyActor, partId: string, b: { at: string; reason: string }): Promise<DealCommission> {
    const at = new Date(b.at);
    const ahead = at.getTime() - Date.now();
    if (ahead <= 0 || ahead > REMIND_MAX_MS) throw new BadRequestException('Pick a time that is still ahead, within a year');
    const { rows } = await this.db.execute(sql`with p as (${PARTS} where not c.dropped and c.id = ${partId} and c.company_id = ${a.companyId}) select ${COLUMNS(sql`p`)} from p`);
    if (!rows[0]) throw new NotFoundException('Commission not found');
    const p = toPart(rows[0]);
    if (p.state !== 'EARNED') refuse('COMMISSION_STATE');
    const dealId = rows[0].deal_id as string;
    await this.db.transaction(async (tx) => {
      const set = { remindAt: at, remindDue: p.dueDate, remindReason: b.reason };
      await tx.insert(commissionReminders).values({ partId, companyId: a.companyId, ...set }).onConflictDoUpdate({ target: commissionReminders.partId, set });
      await this.books.log(tx, a, 'COMMISSION_LATER', { dealId, unit: rows[0].unit as string, untilDay: businessDay(at), reason: b.reason });
    });
    return this.commissions.deal(a, dealId);
  }
}

/** More than this many at once arrive as one alert that opens the list. */
const ONE_BY_ONE = 3;

/**
 * Asks the accountant whether the developer paid, at 10:00 on the day a part is due or at the time they chose, and to record
 * a part the morning after the client reached it. Both come back every morning until they are handled.
 */
@Injectable()
export class CommissionReminders {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly org: OrgService,
    private readonly notify: NotificationsService,
  ) {}

  async sweep(now = new Date()) {
    const at = now.toISOString();
    const hour = sql`make_time(${REMIND_HOUR}, 0, 0)`;
    const { rows } = await this.db.execute(sql`
      with t as (select (${businessDay(now)}::date + ${hour}) at time zone ${tz()} as today_at),
      p as (${PARTS} where not c.dropped and exists (select 1 from finance_books b where b.company_id = c.company_id)),
      w as (
        select p.id, coalesce(p.remind_at, case when p.earned_on is not null then (p.due_date + ${hour}) at time zone ${tz()}
                 else ((coalesce((select max(created_at) from client_payments where deal_id = p.deal_id and removed_at is null), d.created_at) at time zone ${tz()})::date + 1 + ${hour}) at time zone ${tz()} end) as ring_at
          from p join deals d on d.id = p.deal_id where ${VIEWS.OWED} or ${VIEWS.READY})
      select ${COLUMNS(sql`p`)}, s.since::text as since from p join w on w.id = p.id cross join t
        cross join lateral (select greatest(w.ring_at, case when t.today_at <= ${at}::timestamptz then t.today_at else t.today_at - interval '1 day' end) as since) s
        left join commission_reminders r on r.part_id = p.id
       where w.ring_at <= ${at}::timestamptz and coalesce(r.last_sent_at, '-infinity') < s.since order by p.due_date limit 500`);
    const byCompany = new Map<string, typeof rows>();
    for (const r of rows) {
      // Claim each one: another worker that got here first has already moved lastSentAt past this reminder.
      const [mine] = await this.db
        .insert(commissionReminders)
        .values({ partId: r.id as string, companyId: r.company_id as string, lastSentAt: now })
        .onConflictDoUpdate({ target: commissionReminders.partId, set: { lastSentAt: now }, setWhere: sql`coalesce(${commissionReminders.lastSentAt}, '-infinity') < ${r.since}::timestamptz` })
        .returning({ id: commissionReminders.partId });
      if (mine) byCompany.set(r.company_id as string, [...(byCompany.get(r.company_id as string) ?? []), r]);
    }
    for (const [companyId, list] of byCompany) {
      const to = (await this.org.membersByRole(companyId, ['FINANCE'])).map((m) => m.userId);
      if (list.length > ONE_BY_ONE) {
        await this.notify.send(to, { companyId, type: 'COMMISSION_MANY', title: `${list.length} commissions to follow up`, body: 'Record what was earned, and ask the developers for what is due.', data: { n: list.length } });
        continue;
      }
      for (const r of list) {
        const p = toPart(r);
        const developer = (r.developer as string | null) ?? (r.unit as string);
        const data = { developer, code: r.unit, amount: p.left, day: p.dueDate, dealId: r.deal_id };
        await this.notify.send(
          to,
          p.state === 'READY'
            ? { companyId, type: 'COMMISSION_READY', title: `Commission to record: ${developer}`, body: `Unit ${r.unit}: the client has paid enough. EGP ${fmtEgp(p.left)}.`, data }
            : { companyId, type: 'COMMISSION_DUE', title: `Has ${developer} paid Nova?`, body: `Unit ${r.unit}: EGP ${fmtEgp(p.left)}, due ${p.dueDate}.`, data },
        );
      }
    }
  }
}

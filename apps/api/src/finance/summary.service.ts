import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { addMonths, monthEnd, REMIND_HOUR, type ChequeDirection, type MonthSummary } from '@nova/shared';
import type { CompanyActor } from '../auth/decorators';
import { businessDay } from '../common/time';
import { DB } from '../common/tokens';
import { env } from '../config/env';
import type { Db } from '../database/db';
import { NotificationsService } from '../notifications/notifications.service';
import { OrgService } from '../org/org.service';
import { BankService } from './bank.service';
import { BooksService } from './books.service';
import { ChequesService } from './cheques.service';
import { StaffCashService } from './staff-cash.service';

const LISTED = 200;
const DIFFERENCES = 50;

/** One month on a page for the CEO: what moved, whether the bank agrees, and everything out of the ordinary. */
@Injectable()
export class SummaryService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly books: BooksService,
    private readonly bank: BankService,
    private readonly cheques: ChequesService,
    private readonly staff: StaffCashService,
  ) {}

  async get(a: CompanyActor, month: string): Promise<MonthSummary> {
    const b = await this.books.find(a.companyId);
    if (`${month}-01` < b.startDate) month = b.startDate.slice(0, 7);
    const [first, last] = [`${month}-01`, monthEnd(month)];
    const c = a.companyId;
    const inMonth = (col: ReturnType<typeof sql>) => sql`(${col} at time zone ${env().BUSINESS_TZ})::date between ${first} and ${last}`;
    const iso = (v: unknown) => new Date(v as string).toISOString();

    const [money, standIns, reversals, events, bounced, checks, cheques, staffCash] = await Promise.all([
      this.db.execute(sql`
        with e as (
          select e.id, sum(l.amount) filter (where a.money_kind = 'CASH' and l.amount > 0) as inn, -sum(l.amount) filter (where a.money_kind = 'CASH' and l.amount < 0) as out,
                 bool_and(a.money_kind is not distinct from 'CASH') as transfer
            from finance_entries e join finance_lines l on l.entry_id = e.id join finance_accounts a on a.id = l.account_id
            left join finance_entries u on u.id = e.reverses_entry_id left join finance_entries r on r.reverses_entry_id = e.id and r.status = 'POSTED'
           where e.company_id = ${c} and e.status = 'POSTED' and e.entry_date between ${first} and ${last} and e.source <> 'OPENING'
             and (u.id is null or u.entry_date < ${first}) and (r.id is null or r.entry_date > ${last})
           group by e.id)
        select coalesce(sum(inn), 0) as inn, coalesce(sum(out), 0) as out from e where not transfer`),
      this.db.execute(sql`
        select p.id, p.number, p.payee, p.amount, d.name as by_name, f.name as for_name, x.created_at from finance_approvals x
          join finance_payments p on p.id = x.payment_id join users d on d.id = x.decided_by join users f on f.id = x.standing_in_for
         where x.company_id = ${c} and x.decision = 'APPROVED' and ${inMonth(sql`x.created_at`)} order by x.id limit ${LISTED}`),
      this.db.execute(sql`
        select e.id, e.number, u.number as undoes, e.memo, w.name as by_name, (select sum(l.amount) from finance_lines l where l.entry_id = e.id and l.amount > 0) as amount
          from finance_entries e join finance_entries u on u.id = e.reverses_entry_id join users w on w.id = e.created_by
         where e.company_id = ${c} and e.status = 'POSTED' and e.entry_date between ${first} and ${last} order by e.number limit ${LISTED}`),
      this.db.execute(sql`
        select v.type, v.data, v.created_at, u.name as by_name from finance_events v join users u on u.id = v.actor_id
         where v.company_id = ${c} and (v.type = 'MONTH_REOPENED' or (v.type = 'ACCOUNT_ADDED' and v.data->>'type' = 'ASSET')) and ${inMonth(sql`v.created_at`)} order by v.id limit ${LISTED}`),
      this.db.execute(sql`
        select c.id, c.number, c.party, c.direction, c.amount, c.since::text as date from finance_cheques c
         where c.company_id = ${c} and c.status = 'BOUNCED' and c.since between ${first} and ${last} order by c.since limit ${LISTED}`),
      this.bank.checks(a, month),
      this.cheques.summary(a),
      this.staff.summary(a),
    ]);
    const data = (r: Record<string, unknown>) => r['data'] as Record<string, string>;
    return {
      month,
      moneyIn: Number(money.rows[0]['inn']),
      moneyOut: Number(money.rows[0]['out']),
      balance: checks.reduce((n, x) => n + x.books, 0),
      banks: await Promise.all(checks.map(async (x) => ({ ...x, ...(await this.bank.open(a, x.account.id, month, DIFFERENCES)) }))),
      standIns: standIns.rows.map((r) => ({ paymentId: r['id'] as string, number: r['number'] as number, payee: r['payee'] as string, amount: Number(r['amount']), byName: r['by_name'] as string, forName: r['for_name'] as string, at: iso(r['created_at']) })),
      reversals: reversals.rows.map((r) => ({ entryId: r['id'] as string, number: r['number'] as number, undoes: r['undoes'] as number, memo: r['memo'] as string, amount: Number(r['amount']), byName: r['by_name'] as string })),
      reopened: events.rows.filter((r) => r['type'] === 'MONTH_REOPENED').map((r) => ({ month: data(r)['month'], reason: data(r)['reason'], byName: r['by_name'] as string, at: iso(r['created_at']) })),
      newAccounts: events.rows.filter((r) => r['type'] === 'ACCOUNT_ADDED').map((r) => ({ code: data(r)['code'], nameEn: data(r)['nameEn'], nameAr: data(r)['nameAr'], byName: r['by_name'] as string, at: iso(r['created_at']) })),
      bounced: bounced.rows.map((r) => ({ id: r['id'] as string, number: r['number'] as string, party: r['party'] as string, direction: r['direction'] as ChequeDirection, amount: Number(r['amount']), date: r['date'] as string })),
      cheques,
      staffCash,
    };
  }
}

/** On the 1st, the CEO hears that last month's summary is ready, and the accountant that its bank statements are due for checking. */
@Injectable()
export class MonthlyAlerts {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly org: OrgService,
    private readonly notify: NotificationsService,
  ) {}

  async sweep(now = new Date()) {
    const thisMonth = `${businessDay(now).slice(0, 7)}-01`;
    const month = addMonths(thisMonth.slice(0, 7), -1);
    const due = sql`(${thisMonth}::date + make_time(${REMIND_HOUR}, 0, 0)) at time zone ${env().BUSINESS_TZ}`;
    // Claimed as it is found, so it goes out once. Books set up later than the 1st start with the next month.
    const { rows } = await this.db.execute(sql`
      update finance_books b set summary_sent = ${`${month}-01`} from companies c
       where c.id = b.company_id and 'finance' = any (c.modules) and b.start_date <= ${`${month}-01`} and (b.summary_sent is null or b.summary_sent < ${`${month}-01`})
         and ${now.toISOString()}::timestamptz >= ${due} and b.created_at < ${due}
      returning b.company_id`);
    for (const r of rows) {
      const companyId = r['company_id'] as string;
      const accountants = (await this.org.membersByRole(companyId, ['FINANCE'])).map((m) => m.userId);
      const about = { companyId, data: { month } };
      await this.notify.send(await this.org.ceoIds(), { ...about, type: 'MONTH_SUMMARY', title: `The summary for ${month} is ready`, body: 'Money in and out, the bank, cheques and anything unusual.' });
      await this.notify.send(accountants, { ...about, type: 'BANK_CHECK', title: `Check the bank for ${month}`, body: 'Match each bank statement with the books, and count the cash.' });
    }
  }
}

import { BadRequestException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { fmtEgp, REMIND_HOUR, REMIND_MAX_MS, takesCosts, type PersonRef, type StaffCashDetail, type StaffCashItem, type StaffCashSummary, type StaffSettleInput } from '@nova/shared';
import { hasRole } from '../auth/actor';
import type { CompanyActor } from '../auth/decorators';
import { businessDay } from '../common/time';
import { DB } from '../common/tokens';
import { env } from '../config/env';
import type { Db } from '../database/db';
import { employees, financeAccounts, financePayments, financeStaffCash } from '../database/schema';
import { keepsFiles } from '../hr/employment';
import { NotificationsService } from '../notifications/notifications.service';
import { OrgService } from '../org/org.service';
import { ApproverService } from './approver.service';
import { BooksService } from './books.service';
import { EntriesService } from './entries.service';
import { asRefusal, refuse } from './finance.errors';

const LISTED = 200;
const CLASHES = { finance_staff_cash_left: 'STAFF_CASH_OVER' } as const;

/** Cash people hold for the company (عهدة). It is handed over by an approved payment; settling it needs no second approval, only someone other than the person who holds it. */
/** Who holds it. Cash handed over before it was linked to an employee goes by the name on it, if one login here has that name. */
const HOLDER = sql.raw(`case when p.staff_employee_id is not null then h.user_id else (select n.user_id from employees n where n.company_id = p.company_id and lower(trim(n.name)) = lower(trim(p.payee)) limit 1) end`);

@Injectable()
export class StaffCashService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly books: BooksService,
    private readonly entries: EntriesService,
    private readonly approver: ApproverService,
  ) {}

  private async rows(a: CompanyActor, where: ReturnType<typeof sql>): Promise<StaffCashItem[]> {
    const today = businessDay();
    const { approver, standIn } = await this.approver.acting(this.db, a.companyId);
    const approves = hasRole(a, 'CEO') || a.userId === approver?.id || a.userId === standIn?.id;
    const r = await this.db.execute(sql`
      select p.id, p.number, p.payee, p.memo, p.paid_on::text as given_on, s.settle_by::text as settle_by, s.amount, s.left_over, s.remind_at, s.remind_reason,
             ${HOLDER} as holder, exists (select 1 from memberships m where m.user_id = ${HOLDER} and m.company_id = s.company_id and m.role = 'FINANCE' and m.is_active) as books_it
        from finance_staff_cash s join finance_payments p on p.id = s.payment_id left join employees h on h.id = p.staff_employee_id where s.company_id = ${a.companyId} and ${where}
       order by (s.left_over = 0), case when s.left_over > 0 then s.settle_by end, p.number desc limit ${LISTED}`);
    return r.rows.map((x) => ({
      paymentId: x.id as string,
      number: x.number as number,
      name: x.payee as string,
      memo: x.memo as string,
      givenOn: x.given_on as string,
      settleBy: x.settle_by as string,
      amount: Number(x.amount),
      left: Number(x.left_over),
      // The accountant settles it, and for cash the accountant holds, whoever approves payments can too.
      canSettle: x.holder !== a.userId && (hasRole(a, 'FINANCE') || (!!x.books_it && approves)),
      late: Number(x.left_over) > 0 && (x.settle_by as string) < today,
      remind: x.remind_at && Number(x.left_over) > 0 ? { at: new Date(x.remind_at as string).toISOString(), reason: (x.remind_reason as string) ?? '' } : null,
    }));
  }

  /** What is still held first, the soonest to settle on top. Settled ones only on request, the newest 200. */
  list(a: CompanyActor, q: { all?: boolean; q?: string }): Promise<StaffCashItem[]> {
    const text = q.q?.trim().replace(/[%_\\]/g, '');
    return this.rows(a, sql`${q.all ? sql`true` : sql`s.left_over > 0`} and ${text ? sql`(p.payee ilike ${`%${text}%`} or p.memo ilike ${`%${text}%`})` : sql`true`}`);
  }

  async summary(a: CompanyActor): Promise<StaffCashSummary> {
    const r = await this.db.execute(sql`
      select (select count(*) from finance_staff_cash where company_id = ${a.companyId} and left_over > 0) as open,
             (select coalesce(sum(left_over), 0) from finance_staff_cash where company_id = ${a.companyId}) as left_over,
             (select count(*) from finance_staff_cash where company_id = ${a.companyId} and left_over > 0 and settle_by < ${businessDay()}) as late,
             (select coalesce(sum(t.debit - t.credit), 0) from finance_month_totals t join finance_accounts x on x.id = t.account_id where t.company_id = ${a.companyId} and x.purpose = 'STAFF_CASH') as books`);
    const x = r.rows[0];
    return { open: Number(x.open), left: Number(x.left_over), late: Number(x.late), books: Number(x.books) };
  }

  async get(a: CompanyActor, id: string): Promise<StaffCashDetail> {
    const [item] = await this.rows(a, sql`s.payment_id = ${id}`);
    if (!item) throw new NotFoundException('Staff cash not found');
    const r = await this.db.execute(sql`
      select e.id, e.number, e.entry_date::text as date, w.name as by_name, exists (select 1 from finance_entries u where u.reverses_entry_id = e.id and u.status = 'POSTED') as undone,
             coalesce(sum(l.amount) filter (where l.amount > 0 and x.money_kind is null), 0) as spent, coalesce(sum(l.amount) filter (where x.money_kind = 'CASH'), 0) as returned
        from finance_entries e join users w on w.id = e.created_by join finance_lines l on l.entry_id = e.id join finance_accounts x on x.id = l.account_id
       where e.settles_id = ${id} and e.status = 'POSTED' group by e.id, w.name order by e.number`);
    return {
      ...item,
      settlements: r.rows.map((x) => ({ entry: { id: x.id as string, number: x.number as number }, date: x.date as string, spent: Number(x.spent), returned: Number(x.returned), byName: x.by_name as string, undone: x.undone as boolean })),
    };
  }

  /** The employees cash can be handed to. */
  async people(a: CompanyActor): Promise<PersonRef[]> {
    if (!(await keepsFiles(this.db, a.companyId))) return [];
    return this.db.select({ id: employees.id, name: employees.name }).from(employees).where(and(eq(employees.companyId, a.companyId), isNull(employees.leftOn))).orderBy(asc(employees.name), asc(employees.id));
  }

  /** Receipts for what was spent, and cash given back. It can take several times until nothing is left. */
  async settle(a: CompanyActor, id: string, b: StaffSettleInput): Promise<StaffCashDetail> {
    if (b.date > businessDay()) refuse('PAID_FUTURE');
    const cash = await this.get(a, id);
    if (!cash.canSettle) {
      if (!hasRole(a, 'FINANCE')) throw new ForbiddenException('Only the accountant can change the books');
      refuse('STAFF_CASH_OWN');
    }
    await asRefusal(
      () =>
        this.db.transaction(async (tx) => {
          await this.books.lock(tx, a.companyId);
          const [s] = await tx
            .select({ name: financePayments.payee, memo: financePayments.memo })
            .from(financeStaffCash)
            .innerJoin(financePayments, eq(financePayments.id, financeStaffCash.paymentId))
            .where(and(eq(financeStaffCash.paymentId, id), eq(financeStaffCash.companyId, a.companyId)));
          if (!s) throw new NotFoundException('Staff cash not found');
          const back = b.returned;
          const lines = [...b.lines, ...(back ? [{ accountId: back.accountId, amount: back.amount }] : [])];
          if (!lines.length) refuse('LINES');
          const accounts = await tx.select().from(financeAccounts).where(and(eq(financeAccounts.companyId, a.companyId), inArray(financeAccounts.id, lines.map((l) => l.accountId))));
          const by = new Map(accounts.map((x) => [x.id, x]));
          if (lines.some((l) => !by.get(l.accountId)?.isLeaf)) refuse('NOT_LEAF');
          if (b.lines.some((l) => by.get(l.accountId)!.moneyKind || !takesCosts(by.get(l.accountId)!.purpose))) refuse('PAYMENT_LINES');
          if (back && by.get(back.accountId)!.moneyKind !== 'CASH') refuse('PAYMENT_ACCOUNT');
          const held = await this.books.accountFor(tx, a.companyId, 'STAFF_CASH');
          await this.entries.bookSettlement(tx, a, {
            paymentId: id,
            date: b.date,
            memo: `${s.name}: ${s.memo}`,
            lines: [...lines, { accountId: held, amount: -lines.reduce((n, l) => n + l.amount, 0) }],
          });
        }),
      CLASHES,
    );
    return this.get(a, id);
  }

  async remind(a: CompanyActor, id: string, b: { at: string; reason: string }): Promise<StaffCashDetail> {
    const at = new Date(b.at);
    const ahead = at.getTime() - Date.now();
    if (ahead <= 0 || ahead > REMIND_MAX_MS) throw new BadRequestException('Pick a time that is still ahead, within a year');
    await this.db
      .update(financeStaffCash)
      .set({ remindAt: at, remindReason: b.reason })
      .where(and(eq(financeStaffCash.paymentId, id), eq(financeStaffCash.companyId, a.companyId)));
    return this.get(a, id);
  }
}

/** Asks the accountant for the receipts on the agreed day, or at the time they chose, and again every morning until it is settled. */
@Injectable()
export class StaffCashReminders {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly org: OrgService,
    private readonly notify: NotificationsService,
  ) {}

  async sweep(now = new Date()) {
    const at = now.toISOString();
    const tz = env().BUSINESS_TZ;
    // One statement finds and claims them, so two workers never ring for the same one.
    const { rows } = await this.db.execute(sql`
      with t as (select (${businessDay(now)}::date + make_time(${REMIND_HOUR}, 0, 0)) at time zone ${tz} as today_at),
      w as (
        select s.payment_id, coalesce(s.remind_at, (s.settle_by + make_time(${REMIND_HOUR}, 0, 0)) at time zone ${tz}) as ring_at,
               case when t.today_at <= ${at}::timestamptz then t.today_at else t.today_at - interval '1 day' end as morning
          from finance_staff_cash s cross join t where s.left_over > 0)
      update finance_staff_cash s set last_sent_at = ${at}::timestamptz from w, finance_payments p
       where w.payment_id = s.payment_id and p.id = s.payment_id and s.left_over > 0 and w.ring_at <= ${at}::timestamptz and coalesce(s.last_sent_at, '-infinity') < greatest(w.ring_at, w.morning)
      returning (select h.user_id from employees h where h.id = p.staff_employee_id) as holder, s.payment_id, s.company_id, s.left_over, s.settle_by::text as settle_by, p.payee`);
    const people = new Map<string, string[]>();
    for (const r of rows) {
      const companyId = r.company_id as string;
      if (!people.has(companyId)) people.set(companyId, await this.org.desk(companyId, 'FINANCE'));
      const amount = Number(r.left_over);
      // The accountant can't settle their own cash, so someone else is asked about it.
      const others = people.get(companyId)!.filter((id) => id !== r.holder);
      await this.notify.send(others.length ? others : await this.org.desk(companyId, 'GM', r.holder as string), {
        companyId,
        type: 'STAFF_CASH_DUE',
        title: `Has ${r.payee} settled their cash?`,
        body: `EGP ${fmtEgp(amount)} is not settled yet.`,
        data: { staffCashId: r.payment_id, payee: r.payee, amount, day: r.settle_by },
      });
    }
  }
}

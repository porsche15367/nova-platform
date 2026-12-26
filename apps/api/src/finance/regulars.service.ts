import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, eq, inArray, ne, sql } from 'drizzle-orm';
import { fmtEgp, nextDue, REGULAR_AHEAD_DAYS, REMIND_HOUR, takesCosts, type PaymentStatus, type RegularDetail, type RegularEvery, type RegularInput, type RegularItem } from '@nova/shared';
import type { CompanyActor } from '../auth/decorators';
import { businessDay } from '../common/time';
import { DB } from '../common/tokens';
import { env } from '../config/env';
import type { Db, DbOrTx, Tx } from '../database/db';
import { financeAccounts, financePayments, financeRegularLines, financeRegulars } from '../database/schema';
import { NotificationsService } from '../notifications/notifications.service';
import { OrgService } from '../org/org.service';
import { payrollOn } from './payroll-on';
import { BooksService } from './books.service';
import { refuse } from './finance.errors';

const LISTED = 200;
type Regular = typeof financeRegulars.$inferSelect;

/** Rent, internet, software: saved once, and prepared as an ordinary payment each time its date comes. */
@Injectable()
export class RegularsService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly books: BooksService,
  ) {}

  private async rows(a: CompanyActor, id?: string): Promise<RegularItem[]> {
    const today = businessDay();
    const r = await this.db.execute(sql`
      select r.id, r.payee, r.memo, r.every_months, r.next_due::text as next_due, r.active, r.next_due - ${REGULAR_AHEAD_DAYS}::int <= ${today}::date as due,
             (select sum(l.amount) from finance_regular_lines l where l.regular_id = r.id) as amount, p.id as pay_id, p.number, p.status, p.regular_due::text as pay_due
        from finance_regulars r
        left join lateral (select * from finance_payments x where x.regular_id = r.id and x.status <> 'CANCELLED' order by x.regular_due desc limit 1) p on true
       where r.company_id = ${a.companyId} and ${id ? sql`r.id = ${id}` : sql`true`} order by r.active desc, r.next_due, r.payee limit ${LISTED}`);
    return r.rows.map((x) => ({
      id: x.id as string,
      payee: x.payee as string,
      memo: x.memo as string,
      amount: Number(x.amount),
      every: x.every_months as RegularEvery,
      nextDue: x.next_due as string,
      active: x.active as boolean,
      due: (x.active as boolean) && (x.due as boolean),
      late: (x.active as boolean) && (x.next_due as string) < today,
      last: x.pay_id ? { id: x.pay_id as string, number: x.number as number, status: x.status as PaymentStatus, due: x.pay_due as string } : null,
    }));
  }

  /** The soonest first, and the stopped ones last. */
  list(a: CompanyActor): Promise<RegularItem[]> {
    return this.rows(a);
  }

  async get(a: CompanyActor, id: string): Promise<RegularDetail> {
    const [item] = await this.rows(a, id);
    if (!item) throw new NotFoundException('Regular payment not found');
    const [r] = await this.db.select({ moneyAccountId: financeRegulars.moneyAccountId }).from(financeRegulars).where(eq(financeRegulars.id, id));
    const lines = await this.db
      .select({ accountId: financeRegularLines.accountId, accountCode: financeAccounts.code, accountNameEn: financeAccounts.nameEn, accountNameAr: financeAccounts.nameAr, amount: financeRegularLines.amount, memo: financeRegularLines.memo })
      .from(financeRegularLines)
      .innerJoin(financeAccounts, eq(financeAccounts.id, financeRegularLines.accountId))
      .where(eq(financeRegularLines.regularId, id))
      .orderBy(asc(financeRegularLines.position));
    return { ...item, moneyAccountId: r.moneyAccountId, lines };
  }

  private async lock(tx: Tx, companyId: string, id: string): Promise<Regular> {
    const [r] = await tx.select().from(financeRegulars).where(and(eq(financeRegulars.id, id), eq(financeRegulars.companyId, companyId))).for('update');
    if (!r) throw new NotFoundException('Regular payment not found');
    return r;
  }

  private async write(tx: Tx, a: CompanyActor, b: RegularInput, was?: Regular): Promise<string> {
    const ids = [...new Set([b.moneyAccountId, ...b.lines.map((l) => l.accountId)])];
    const accounts = await tx.select().from(financeAccounts).where(and(eq(financeAccounts.companyId, a.companyId), inArray(financeAccounts.id, ids)));
    if (accounts.length !== ids.length || accounts.some((x) => !x.isLeaf)) refuse('NOT_LEAF');
    if (accounts.some((x) => !x.active)) refuse('CLOSED_ACCOUNT');
    const by = new Map(accounts.map((x) => [x.id, x]));
    if (by.get(b.moneyAccountId)!.moneyKind !== 'CASH') refuse('PAYMENT_ACCOUNT');
    if (b.lines.some((l) => by.get(l.accountId)!.moneyKind || !takesCosts(by.get(l.accountId)!.purpose))) refuse('PAYMENT_LINES');
    if (b.lines.some((l) => by.get(l.accountId)!.purpose === 'SALARIES') && (await payrollOn(tx, a.companyId))) refuse('PAYROLL_ACCOUNT');
    const moved = b.nextDue !== was?.nextDue;
    const values = {
      payee: b.payee,
      memo: b.memo,
      moneyAccountId: b.moneyAccountId,
      everyMonths: b.every,
      nextDue: b.nextDue,
      ...(moved ? { dayOfMonth: Number(b.nextDue.slice(8)), lastSentAt: null } : {}),
    };
    const [r] = was
      ? await tx.update(financeRegulars).set(values).where(eq(financeRegulars.id, was.id)).returning({ id: financeRegulars.id })
      : await tx.insert(financeRegulars).values({ ...values, companyId: a.companyId, dayOfMonth: Number(b.nextDue.slice(8)) }).returning({ id: financeRegulars.id });
    if (moved && was && (await this.taken(tx, r.id, b.nextDue))) refuse('REGULAR_DONE');
    await tx.delete(financeRegularLines).where(eq(financeRegularLines.regularId, r.id));
    await tx.insert(financeRegularLines).values(b.lines.map((l, position) => ({ companyId: a.companyId, regularId: r.id, accountId: l.accountId, amount: l.amount, memo: l.memo || null, position })));
    await this.books.log(tx, a, was ? 'REGULAR_CHANGED' : 'REGULAR_ADDED', { regularId: r.id, payee: b.payee });
    return r.id;
  }

  async create(a: CompanyActor, b: RegularInput): Promise<{ id: string }> {
    return this.db.transaction(async (tx) => {
      await this.books.lock(tx, a.companyId);
      return { id: await this.write(tx, a, b) };
    });
  }

  async update(a: CompanyActor, id: string, b: RegularInput) {
    await this.db.transaction(async (tx) => {
      await this.books.lock(tx, a.companyId);
      await this.write(tx, a, b, await this.lock(tx, a.companyId, id));
    });
    return { ok: true };
  }

  async setActive(a: CompanyActor, id: string, active: boolean) {
    await this.db.transaction(async (tx) => {
      const r = await this.lock(tx, a.companyId, id);
      if (r.active === active) return;
      if (active && (await payrollOn(tx, a.companyId))) {
        const lines = await tx.select({ purpose: financeAccounts.purpose }).from(financeRegularLines).innerJoin(financeAccounts, eq(financeAccounts.id, financeRegularLines.accountId)).where(eq(financeRegularLines.regularId, id));
        if (lines.some((l) => l.purpose === 'SALARIES')) refuse('PAYROLL_ACCOUNT');
      }
      await tx.update(financeRegulars).set({ active, lastSentAt: null }).where(eq(financeRegulars.id, id));
      await this.books.log(tx, a, active ? 'REGULAR_CHANGED' : 'REGULAR_STOPPED', { regularId: id, payee: r.payee });
    });
    return { ok: true };
  }

  /** The regular payments that pay salaries, which payroll replaces. */
  async ofSalaries(db: DbOrTx, companyId: string): Promise<Array<{ id: string; payee: string; memo: string }>> {
    const { rows } = await db.execute(sql`
      select r.id, r.payee, r.memo from finance_regulars r where r.company_id = ${companyId} and r.active
         and exists (select 1 from finance_regular_lines l join finance_accounts x on x.id = l.account_id where l.regular_id = r.id and x.purpose = 'SALARIES') order by r.payee`);
    return rows as Array<{ id: string; payee: string; memo: string }>;
  }

  async stopSalaries(tx: Tx, a: CompanyActor) {
    for (const r of await this.ofSalaries(tx, a.companyId)) {
      await tx.update(financeRegulars).set({ active: false, lastSentAt: null }).where(eq(financeRegulars.id, r.id));
      await this.books.log(tx, a, 'REGULAR_STOPPED', { regularId: r.id, payee: r.payee });
    }
  }

  async skip(a: CompanyActor, id: string, due: string): Promise<{ nextDue: string }> {
    return this.db.transaction(async (tx) => {
      const r = await this.take(tx, a.companyId, { id, due });
      await this.books.log(tx, a, 'REGULAR_SKIPPED', { regularId: id, payee: r.payee, fromDay: due });
      return { nextDue: r.nextDue };
    });
  }

  private async taken(tx: Tx, id: string, due: string): Promise<boolean> {
    const [p] = await tx
      .select({ id: financePayments.id })
      .from(financePayments)
      .where(and(eq(financePayments.regularId, id), eq(financePayments.regularDue, due), ne(financePayments.status, 'CANCELLED')));
    return !!p;
  }

  /** This turn is being paid or skipped, so the date moves to the next one nothing was prepared for. */
  async take(tx: Tx, companyId: string, turn: { id: string; due: string }): Promise<{ payee: string; nextDue: string }> {
    const r = await this.lock(tx, companyId, turn.id);
    // Two people, or one with an old page open, must not pay the same turn or the one after it.
    if (!r.active || r.nextDue !== turn.due) refuse('REGULAR_DONE');
    let due = r.nextDue;
    do due = nextDue(due, r.everyMonths, r.dayOfMonth);
    while (await this.taken(tx, r.id, due));
    await tx.update(financeRegulars).set({ nextDue: due, lastSentAt: null }).where(eq(financeRegulars.id, r.id));
    return { payee: r.payee, nextDue: due };
  }

  /** Its payment was cancelled, so that turn is waiting again. */
  async giveBack(tx: Tx, id: string, due: string) {
    await tx
      .update(financeRegulars)
      .set({ nextDue: sql`least(${financeRegulars.nextDue}, ${due}::date)`, lastSentAt: null })
      .where(eq(financeRegulars.id, id));
  }
}

/** Tells the accountant 5 days before a regular payment, on its day, and every morning after until it is prepared or skipped. */
@Injectable()
export class RegularReminders {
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
        select r.id, (r.next_due - ${REGULAR_AHEAD_DAYS}::int + make_time(${REMIND_HOUR}, 0, 0)) at time zone ${tz} as first_at, (r.next_due + make_time(${REMIND_HOUR}, 0, 0)) at time zone ${tz} as due_at,
               case when t.today_at <= ${at}::timestamptz then t.today_at else t.today_at - interval '1 day' end as morning
          from finance_regulars r cross join t where r.active)
      update finance_regulars r set last_sent_at = ${at}::timestamptz from w
       where w.id = r.id and r.active and w.first_at <= ${at}::timestamptz
         and coalesce(r.last_sent_at, '-infinity') < case when w.due_at <= ${at}::timestamptz then greatest(w.due_at, w.morning) else w.first_at end
      returning r.id, r.company_id, r.payee, r.memo, r.next_due::text as next_due, (select sum(l.amount) from finance_regular_lines l where l.regular_id = r.id) as amount`);
    const people = new Map<string, string[]>();
    for (const r of rows) {
      const companyId = r.company_id as string;
      if (!people.has(companyId)) people.set(companyId, (await this.org.membersByRole(companyId, ['FINANCE'])).map((m) => m.userId));
      const amount = Number(r.amount);
      await this.notify.send(people.get(companyId)!, {
        companyId,
        type: 'REGULAR_DUE',
        title: `Time to pay ${r.payee}`,
        body: `EGP ${fmtEgp(amount)} for ${r.memo}.`,
        data: { regularId: r.id, payee: r.payee, memo: r.memo, amount, day: r.next_due },
      });
    }
  }
}

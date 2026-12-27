import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, desc, eq, gte, inArray, isNull, sql } from 'drizzle-orm';
import {
  addMonths,
  insuranceLaw,
  monthEnd,
  SALARIES_PAYEE,
  salariesMemo,
  STARTER_TREE,
  type AccountPurpose,
  type ExtraInput,
  type NotificationItem,
  type PayMethod,
  type Payroll,
  type PayrollMonthItem,
  type PayrollRow,
  type PayrollSendInput,
  type PayrollSettings,
  type PayrollSetup,
  type PayrollTotals,
} from '@nova/shared';
import { hasRole } from '../auth/actor';
import type { CompanyActor } from '../auth/decorators';
import { businessDay } from '../common/time';
import { DB } from '../common/tokens';
import type { Db, DbOrTx, Tx } from '../database/db';
import { commissionApprovals, employeeLeavings, employees, financeAccounts, financeEntries, financePayments, advanceRepayments, payrollExtras, payrollRuns, payrollSettings, payrollSlips, users } from '../database/schema';
import { ApproverService } from '../finance/approver.service';
import { BooksService } from '../finance/books.service';
import { EntriesService } from '../finance/entries.service';
import { asRefusal, refuse } from '../finance/finance.errors';
import { PaymentsService } from '../finance/payments.service';
import { RegularsService } from '../finance/regulars.service';
import { NotificationsService } from '../notifications/notifications.service';
import { OrgService } from '../org/org.service';
import { hrRefuse } from './hr.errors';
import { PayrollCalc, type Draft, type Run, type Settings } from './payroll-calc.service';
import { sharesToApprove } from './commission-approvals.service';

/** The accounts a payroll books on. */
const ACCOUNTS: AccountPurpose[] = ['SALARIES', 'SALARIES_DUE', 'TEAM_OWED', 'SALARY_TAX', 'INSURANCE', 'INSURANCE_COST', 'ADVANCES'];
const EN_MONTH = new Intl.DateTimeFormat('en', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const monthName = (m: string) => EN_MONTH.format(new Date(`${m}-01T00:00:00Z`));

/** A month's salaries: worked out by Nova, checked by HR, approved by whoever approves payments, and paid by the accountant. */
@Injectable()
export class PayrollService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly calc: PayrollCalc,
    private readonly books: BooksService,
    private readonly entries: EntriesService,
    private readonly payments: PaymentsService,
    private readonly regulars: RegularsService,
    private readonly approver: ApproverService,
    private readonly org: OrgService,
    private readonly notify: NotificationsService,
  ) {}

  // ---------- setup ----------

  async settings(db: DbOrTx, companyId: string): Promise<Settings> {
    const [s] = await db.select().from(payrollSettings).where(eq(payrollSettings.companyId, companyId));
    return s ?? hrRefuse('PAY_NOT_SET');
  }

  private async started(db: DbOrTx, companyId: string): Promise<boolean> {
    const [r] = await db.select({ id: payrollRuns.id }).from(payrollRuns).where(and(eq(payrollRuns.companyId, companyId), sql`${payrollRuns.status} <> 'DRAFT'`)).limit(1);
    return !!r;
  }

  async setup(a: CompanyActor): Promise<PayrollSetup> {
    await this.books.find(a.companyId);
    const [s] = await this.db.select().from(payrollSettings).where(eq(payrollSettings.companyId, a.companyId));
    const accounts = await this.db
      .select({ id: financeAccounts.id, nameEn: financeAccounts.nameEn, nameAr: financeAccounts.nameAr, cashBox: financeAccounts.cashBox })
      .from(financeAccounts)
      .where(and(eq(financeAccounts.companyId, a.companyId), eq(financeAccounts.moneyKind, 'CASH'), eq(financeAccounts.isLeaf, true), eq(financeAccounts.active, true)))
      .orderBy(asc(financeAccounts.code));
    return {
      settings: s ? { firstMonth: s.firstMonth, payDay: s.payDay, bankAccountId: s.bankAccountId, cashAccountId: s.cashAccountId, freeMinutes: s.freeMinutes, tax: s.tax, insurance: s.insurance, law: s.law ?? null } : null,
      law: insuranceLaw(businessDay().slice(0, 7)),
      accounts,
      canChangeStart: !(await this.started(this.db, a.companyId)),
      regulars: s ? [] : await this.regulars.ofSalaries(this.db, a.companyId),
    };
  }

  async saveSetup(a: CompanyActor, b: PayrollSettings): Promise<PayrollSetup> {
    await this.db.transaction(async (tx) => {
      const books = await this.books.lock(tx, a.companyId);
      const [was] = await tx.select().from(payrollSettings).where(eq(payrollSettings.companyId, a.companyId));
      if (was?.firstMonth !== b.firstMonth) {
        if (await this.started(tx, a.companyId)) hrRefuse('PAY_STARTED');
        if (`${b.firstMonth}-01` < books.startDate || (books.lockedThrough && `${b.firstMonth}-01` <= books.lockedThrough)) refuse('LOCKED');
      }
      const ids = [...new Set([b.bankAccountId, b.cashAccountId].filter((x) => x !== null))];
      const money = ids.length ? await tx.select().from(financeAccounts).where(and(eq(financeAccounts.companyId, a.companyId), inArray(financeAccounts.id, ids), eq(financeAccounts.moneyKind, 'CASH'), eq(financeAccounts.isLeaf, true), eq(financeAccounts.active, true))) : [];
      if (!ids.length || money.length !== ids.length) hrRefuse('PAY_ACCOUNT');
      await this.accounts(tx, a.companyId);
      const row = { firstMonth: b.firstMonth, payDay: b.payDay, bankAccountId: b.bankAccountId, cashAccountId: b.cashAccountId, freeMinutes: b.freeMinutes, tax: b.tax, insurance: b.insurance, law: b.law, updatedBy: a.userId, updatedAt: new Date() };
      await tx.insert(payrollSettings).values({ companyId: a.companyId, ...row }).onConflictDoUpdate({ target: payrollSettings.companyId, set: row });
      if (!was) await this.regulars.stopSalaries(tx, a);
      await this.books.log(tx, a, 'PAYROLL_SET', { month: b.firstMonth });
    });
    return this.setup(a);
  }

  /** Books set up before payroll may lack one of its accounts. It is added where the starter tree has it. */
  private async accounts(tx: Tx, companyId: string) {
    const all = await tx.select().from(financeAccounts).where(eq(financeAccounts.companyId, companyId));
    for (const purpose of ACCOUNTS) {
      if (all.some((x) => x.purpose === purpose)) continue;
      const s = STARTER_TREE.find((x) => x.purpose === purpose)!;
      const parent = all.find((x) => x.code === s.code.slice(0, 2) && !x.isLeaf);
      const same = all.find((x) => x.code === s.code);
      if (same ? !same.isLeaf || !same.active || same.moneyKind || same.purpose : !parent) hrRefuse('PAY_ACCOUNT');
      if (same) await tx.update(financeAccounts).set({ purpose }).where(eq(financeAccounts.id, same.id));
      else await tx.insert(financeAccounts).values({ companyId, parentId: parent!.id, code: s.code, nameEn: s.en, nameAr: s.ar, type: parent!.type, isLeaf: true, purpose });
    }
  }

  // ---------- reading ----------

  /** HR and the accountant, and whoever approves payments today. */
  /** Nobody approves their own salary, except the CEO. */
  private async ownSlip(db: DbOrTx, a: CompanyActor, runId: string): Promise<boolean> {
    if (hasRole(a, 'CEO')) return false;
    return (await this.paidIn(db, runId)).has(a.userId);
  }

  private async paidIn(db: DbOrTx, runId: string): Promise<Set<string | null>> {
    const rows = await db.select({ userId: employees.userId }).from(payrollSlips).innerJoin(employees, eq(employees.id, payrollSlips.employeeId)).where(eq(payrollSlips.runId, runId));
    return new Set(rows.map((r) => r.userId));
  }

  private async canDecide(db: DbOrTx, a: CompanyActor): Promise<boolean> {
    const { approver, standIn } = await this.approver.acting(db, a.companyId);
    return a.userId === approver?.id || a.userId === standIn?.id;
  }
  private async assertReads(a: CompanyActor) {
    if (!hasRole(a, 'CEO', 'HR', 'FINANCE') && !(await this.canDecide(this.db, a))) refuse('NOT_APPROVER');
  }

  /** Every month from the first one to this one, newest first. */
  async months(a: CompanyActor): Promise<PayrollMonthItem[]> {
    const [s] = await this.db.select().from(payrollSettings).where(eq(payrollSettings.companyId, a.companyId));
    if (!s) return [];
    await this.assertReads(a);
    const { rows } = await this.db.execute(sql`
      select r.month, r.status, count(p.id)::int as people, coalesce(sum(p.net), 0) as net,
             r.status = 'APPROVED' and not exists (select 1 from finance_payments f where f.payroll_run_id = r.id and f.status = 'APPROVED') as paid
        from payroll_runs r left join payroll_slips p on p.run_id = r.id where r.company_id = ${a.companyId} group by r.id`);
    const by = new Map(rows.map((r) => [r.month as string, r]));
    const out: PayrollMonthItem[] = [];
    const now = businessDay().slice(0, 7);
    for (let m = now > s.firstMonth ? now : s.firstMonth; m >= s.firstMonth; m = addMonths(m, -1)) {
      const r = by.get(m);
      out.push({ month: m, status: (r?.status as PayrollMonthItem['status']) ?? null, people: Number(r?.people ?? 0), net: Number(r?.net ?? 0), paid: !!r?.paid });
    }
    return out;
  }

  private async find(db: DbOrTx, companyId: string, month: string): Promise<Run | null> {
    const [r] = await db.select().from(payrollRuns).where(and(eq(payrollRuns.companyId, companyId), eq(payrollRuns.month, month)));
    return r ?? null;
  }

  async get(a: CompanyActor, month: string): Promise<Payroll> {
    await this.assertReads(a);
    const s = await this.settings(this.db, a.companyId);
    if (month < s.firstMonth) throw new NotFoundException('This month was not paid through Nova');
    if (month > businessDay().slice(0, 7)) hrRefuse('PAY_EARLY');
    const run = await this.find(this.db, a.companyId, month);
    const people = await this.db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, [run?.preparedBy, run?.decidedBy].filter((x): x is string => !!x)));
    const who = (id?: string | null) => people.find((p) => p.id === id) ?? null;
    const payments = run
      ? await this.db
          .select({ id: financePayments.id, number: financePayments.number, status: financePayments.status, method: financePayments.payMethod, amount: financePayments.amount, paidOn: financePayments.paidOn })
          .from(financePayments)
          .where(and(eq(financePayments.payrollRunId, run.id), sql`finance_payment_live(${financePayments.id})`))
          .orderBy(asc(financePayments.number))
      : [];
    const paidOn = new Map(payments.map((p) => [p.method, p.status === 'PAID' ? p.paidOn : null]));
    let rows: PayrollRow[];
    let [from, through] = [run?.fromDay ?? null, run?.throughDay ?? null];
    if (run && run.status !== 'DRAFT') {
      rows = (await this.calc.slips(this.db, [run.id])).map(({ s: p, e }) => ({ ...slipOf(p, e, month, paidOn.get(p.method) ?? null), flags: [], mine: e.userId === a.userId }));
    } else {
      const now = await this.calc.month(this.db, s, month, run?.id ?? null);
      [from, through] = [now.period.from, now.period.through];
      rows = now.people.map((p) => ({ ...draftOf(p, month), flags: p.flags, mine: p.e.userId === a.userId }));
    }
    const [entry] = run?.entryId ? await this.db.select({ id: financeEntries.id, number: financeEntries.number }).from(financeEntries).where(eq(financeEntries.id, run.entryId)) : [];
    const waiting = await sharesToApprove(this.db, a.companyId);
    const [next] = await this.db
      .select({ n: sql<string>`coalesce(sum(${commissionApprovals.amount}), 0)` })
      .from(commissionApprovals)
      .where(and(eq(commissionApprovals.companyId, a.companyId), isNull(commissionApprovals.runId), gte(commissionApprovals.approvedOn, `${month}-01`), sql`not exists (select 1 from commission_shares x join commission_parts c on c.id = x.part_id join deals d on d.id = c.deal_id
        where x.entry_id = ${commissionApprovals.entryId} and x.user_id = ${commissionApprovals.userId} and d.finance_status = 'CANCELLED')`));
    return {
      id: run?.id ?? null,
      month,
      status: run?.status ?? 'DRAFT',
      from: from!,
      through: through!,
      rows,
      totals: totalsOf(rows),
      preparedBy: who(run?.preparedBy),
      sentAt: run?.sentAt?.toISOString() ?? null,
      decidedBy: who(run?.decidedBy),
      decidedAt: run?.decidedAt?.toISOString() ?? null,
      note: run?.note ?? null,
      payments: payments.map(({ paidOn: _, method, ...p }) => ({ ...p, method: method! })),
      entry: entry ? { id: entry.id, number: entry.number! } : null,
      canDecide: (await this.canDecide(this.db, a)) && !(run?.status === 'PENDING' && (await this.ownSlip(this.db, a, run.id))),
      commissionWaiting: waiting.reduce((n, x) => n + x.payable, 0),
      commissionNext: Number(next.n),
    };
  }

  // ---------- preparing ----------

  /** The month's draft, made when something is first written on it. */
  private async draft(tx: Tx, companyId: string, month: string): Promise<Run> {
    const s = await this.settings(tx, companyId);
    if (month < s.firstMonth) throw new NotFoundException('This month was not paid through Nova');
    if (month > businessDay().slice(0, 7)) hrRefuse('PAY_EARLY');
    await tx.insert(payrollRuns).values({ companyId, month }).onConflictDoNothing();
    const [r] = await tx.select().from(payrollRuns).where(and(eq(payrollRuns.companyId, companyId), eq(payrollRuns.month, month))).for('update');
    if (r.status !== 'DRAFT') hrRefuse('PAY_MOVED');
    return r;
  }

  async addExtra(a: CompanyActor, month: string, b: ExtraInput): Promise<Payroll> {
    await this.db.transaction(async (tx) => {
      const run = await this.draft(tx, a.companyId, month);
      const [e] = await tx.select().from(employees).where(and(eq(employees.id, b.employeeId), eq(employees.companyId, a.companyId)));
      if (!e) throw new NotFoundException('Employee not found');
      if (e.userId === a.userId) hrRefuse('PAY_SELF');
      if ((e.startDate && e.startDate > monthEnd(month)) || (e.leftOn && e.leftOn < `${addMonths(month, -2)}-01`)) hrRefuse('NOT_WORKING');
      await tx.insert(payrollExtras).values({ companyId: a.companyId, runId: run.id, ...b, addedBy: a.userId });
    });
    return this.get(a, month);
  }

  async removeExtra(a: CompanyActor, month: string, id: string): Promise<Payroll> {
    await this.db.transaction(async (tx) => {
      const run = await this.draft(tx, a.companyId, month);
      const [x] = await tx
        .select({ userId: employees.userId })
        .from(payrollExtras)
        .innerJoin(employees, eq(employees.id, payrollExtras.employeeId))
        .where(and(eq(payrollExtras.id, id), eq(payrollExtras.runId, run.id)));
      if (!x) throw new NotFoundException('Not found');
      if (x.userId === a.userId) hrRefuse('PAY_SELF');
      await tx.delete(payrollExtras).where(eq(payrollExtras.id, id));
    });
    return this.get(a, month);
  }

  /** Fixes the month's amounts and asks for approval. */
  async send(a: CompanyActor, month: string, b: PayrollSendInput): Promise<Payroll> {
    const net = await this.db.transaction(async (tx) => {
      // One at a time with approving commission and with paying, which hold the same row.
      await this.books.lock(tx, a.companyId);
      if (await this.canDecide(tx, a)) hrRefuse('PAY_APPROVER');
      const run = await this.draft(tx, a.companyId, month);
      const s = await this.settings(tx, a.companyId);
      if (month !== s.firstMonth && (await this.find(tx, a.companyId, addMonths(month, -1)))?.status !== 'APPROVED') hrRefuse('PAY_ORDER');
      const { period, people } = await this.calc.month(tx, s, month, run.id);
      if (people.some((p) => p.net < 0)) hrRefuse('PAY_NEGATIVE');
      if (!b.leaveOut && people.some((p) => p.flags.includes('NO_SALARY') && !p.lines.length)) hrRefuse('PAY_LEFT_OUT');
      const paid = people.filter((p) => p.lines.length);
      if (!paid.length) hrRefuse('PAY_EMPTY');
      const total = paid.reduce((n, p) => n + p.net, 0);
      if (total !== b.net) hrRefuse('PAY_MOVED');
      if (!s.cashAccountId && paid.some((p) => p.method === 'CASH' && p.net)) hrRefuse('PAY_ACCOUNT');
      await tx.insert(payrollSlips).values(
        paid.map((p) => ({
          companyId: a.companyId,
          runId: run.id,
          employeeId: p.e.id,
          lines: p.lines,
          time: p.time,
          gross: p.gross,
          taxable: p.taxable,
          tax: p.tax,
          net: p.net,
          companyInsurance: p.companyInsurance,
          method: p.method,
          bankName: p.method === 'BANK' ? p.e.bankName : null,
          bankAccount: p.method === 'BANK' ? p.e.bankAccount : null,
        })),
      );
      const repay = paid.flatMap((p) => p.repayments.map((r) => ({ ...r, runId: run.id })));
      if (repay.length) await tx.insert(advanceRepayments).values(repay);
      const approvals = paid.flatMap((p) => p.approvalIds);
      if (approvals.length) await tx.update(commissionApprovals).set({ runId: run.id }).where(inArray(commissionApprovals.id, approvals));
      for (const { last } of paid) if (last) await tx.update(employeeLeavings).set({ settledRunId: run.id, settledDays: last.days }).where(eq(employeeLeavings.id, last.leavingId));
      await tx
        .update(payrollRuns)
        .set({ status: 'PENDING', fromDay: period.from, throughDay: period.through, preparedBy: a.userId, sentAt: new Date(), decidedBy: null, decidedAt: null, note: null })
        .where(eq(payrollRuns.id, run.id));
      return total;
    });
    const { approver, standIn } = await this.approver.acting(this.db, a.companyId);
    // Whoever is paid by it can't approve it, so the CEO is asked instead.
    const run = await this.find(this.db, a.companyId, month);
    const paid = await this.paidIn(this.db, run!.id);
    const may = [approver?.id, standIn?.id].filter((id) => id && !paid.has(id));
    await this.tell(may.length ? may : await this.org.ceoIds(), a, 'PAYROLL_TO_APPROVE', `Approve the salaries of ${monthName(month)}?`, `${a.name} prepared them.`, { month, amount: net });
    return this.get(a, month);
  }

  // ---------- deciding ----------

  async decide(a: CompanyActor, month: string, b: { approve: boolean; net: number; note: string | null }): Promise<Payroll> {
    const run = await asRefusal(() =>
      this.db.transaction(async (tx) => {
        const books = await this.books.lock(tx, a.companyId);
        const { standingInFor } = await this.approver.assertCanDecide(tx, a);
        const run = await this.lockRun(tx, a.companyId, month);
        if (run.status !== 'PENDING') hrRefuse('PAY_MOVED');
        const slips = await tx.select().from(payrollSlips).where(eq(payrollSlips.runId, run.id));
        if (await this.ownSlip(tx, a, run.id)) hrRefuse('PAY_OWN');
        const net = slips.reduce((n, p) => n + p.net, 0);
        // It may have been taken back and sent again with other amounts while this page was open.
        if (net !== b.net) hrRefuse('PAY_MOVED');
        if (!b.approve) {
          await this.thaw(tx, run);
          await tx.update(payrollRuns).set({ decidedBy: a.userId, decidedAt: new Date(), note: b.note }).where(eq(payrollRuns.id, run.id));
          return run;
        }
        const { rows: gone } = await tx.execute(sql`
          select 1 from commission_approvals v join commission_shares x on x.entry_id = v.entry_id and x.user_id = v.user_id join commission_parts c on c.id = x.part_id join deals d on d.id = c.deal_id
           where v.run_id = ${run.id} and d.finance_status = 'CANCELLED' limit 1`);
        if (gone.length) hrRefuse('PAY_CANCELLED');
        const s = await this.settings(tx, a.companyId);
        const today = businessDay();
        const locked = !!books.lockedThrough && monthEnd(month) <= books.lockedThrough;
        const entry = await this.entries.bookPayroll(tx, a, { runId: run.id, date: locked ? today : monthEnd(month), memo: salariesMemo(month), lines: await this.lines(tx, a.companyId, slips) });
        const parts = (['BANK', 'CASH'] as PayMethod[]).flatMap((method) => {
          const list = slips.filter((p) => p.method === method && p.net);
          const accountId = method === 'BANK' ? s.bankAccountId : s.cashAccountId;
          if (!list.length) return [];
          return [{ method, accountId: accountId ?? hrRefuse('PAY_ACCOUNT'), amount: list.reduce((n, p) => n + p.net, 0) }];
        });
        await this.payments.paySalaries(tx, a, { runId: run.id, preparedBy: run.preparedBy!, payee: SALARIES_PAYEE, memo: salariesMemo(month), standingInFor, parts });
        await tx.update(payrollRuns).set({ status: 'APPROVED', entryId: entry.id, decidedBy: a.userId, decidedAt: new Date(), note: null }).where(eq(payrollRuns.id, run.id));
        return run;
      }),
    );
    const name = monthName(month);
    if (b.approve) {
      const accountants = await this.org.desk(a.companyId, 'FINANCE');
      await this.tell([run.preparedBy, ...accountants], a, 'PAYROLL_APPROVED', `Salaries of ${name} are approved`, 'They can be paid now.', { month, amount: b.net });
    } else await this.tell([run.preparedBy], a, 'PAYROLL_REJECTED', `Salaries of ${name} were sent back`, b.note ?? '', { month, reason: b.note });
    return this.get(a, month);
  }

  /** The other side of the payslips: what the month cost, and what is now owed to people, the tax office and social insurance. */
  private async lines(tx: Tx, companyId: string, slips: Array<typeof payrollSlips.$inferSelect>) {
    const t = totalsOf(slips);
    const list: Array<[AccountPurpose, number]> = [
      ['SALARIES', t.gross - t.commission],
      ['TEAM_OWED', t.commission],
      ['INSURANCE_COST', t.companyInsurance],
      ['SALARY_TAX', -(t.tax + t.fund)],
      ['INSURANCE', -(t.insurance + t.companyInsurance)],
      ['ADVANCES', -t.advances],
      ['SALARIES_DUE', -t.net],
    ];
    const out = [];
    for (const [purpose, amount] of list) if (amount) out.push({ accountId: await this.books.accountFor(tx, companyId, purpose), amount, memo: null });
    return out;
  }

  private async lockRun(tx: Tx, companyId: string, month: string): Promise<Run> {
    const [r] = await tx.select().from(payrollRuns).where(and(eq(payrollRuns.companyId, companyId), eq(payrollRuns.month, month))).for('update');
    if (!r) throw new NotFoundException('Payroll not found');
    return r;
  }

  /** Back to a draft: its payslips are dropped and worked out again from then on. What HR added by hand stays. */
  private async thaw(tx: Tx, run: Run) {
    await tx.update(payrollRuns).set({ status: 'DRAFT', entryId: null, sentAt: null, fromDay: null, throughDay: null }).where(eq(payrollRuns.id, run.id));
    await tx.update(commissionApprovals).set({ runId: null }).where(eq(commissionApprovals.runId, run.id));
    await tx.update(employeeLeavings).set({ settledRunId: null, settledDays: null }).where(eq(employeeLeavings.settledRunId, run.id));
    await tx.delete(advanceRepayments).where(eq(advanceRepayments.runId, run.id));
    await tx.delete(payrollSlips).where(eq(payrollSlips.runId, run.id));
  }

  /** To correct something after it was sent, or approved and not yet paid. */
  async takeBack(a: CompanyActor, month: string, reason: string): Promise<Payroll> {
    const was = await asRefusal(() =>
      this.db.transaction(async (tx) => {
        const books = await this.books.lock(tx, a.companyId);
        const run = await this.lockRun(tx, a.companyId, month);
        if (run.status === 'DRAFT') hrRefuse('PAY_MOVED');
        const next = await this.find(tx, a.companyId, addMonths(month, 1));
        if (next && next.status !== 'DRAFT') hrRefuse('PAY_ORDER');
        await this.payments.dropSalaries(tx, run.id);
        await this.thaw(tx, run);
        if (!run.entryId) return run;
        const locked = !!books.lockedThrough && monthEnd(month) <= books.lockedThrough;
        await this.entries.reverseIn(tx, a, run.entryId, { date: locked ? businessDay() : monthEnd(month), reason });
        return run;
      }),
    );
    // Whoever approved it, or was asked to, learns that it no longer stands.
    const { approver, standIn } = await this.approver.acting(this.db, a.companyId);
    const accountants = was.status === 'APPROVED' ? await this.org.desk(a.companyId, 'FINANCE') : [];
    await this.tell([was.status === 'APPROVED' ? was.decidedBy : null, approver?.id, standIn?.id, was.preparedBy, ...accountants], a, 'PAYROLL_TAKEN_BACK', `Salaries of ${monthName(month)} were taken back`, reason, { month, reason });
    return this.get(a, month);
  }

  // ---------- changes someone should know about ----------

  private async tell(ids: Array<string | null | undefined>, a: CompanyActor, type: NotificationItem['type'], title: string, body: string, data: Record<string, unknown>) {
    const to = [...new Set(ids.filter((x): x is string => !!x && x !== a.userId))];
    if (to.length) await this.notify.send(to, { companyId: a.companyId, type, title, body, data: { ...data, by: a.name } });
  }
}

/** The payslips an employee sees: approved months only. */
export async function ownSlips(db: DbOrTx, employeeId: string) {
  const rows = await db
    .select({
      s: payrollSlips,
      e: employees,
      month: payrollRuns.month,
      paidOn: sql<string | null>`(select f.paid_on::text from finance_payments f where f.payroll_run_id = ${payrollSlips.runId} and f.pay_method = ${payrollSlips.method} and f.status = 'PAID' and finance_payment_live(f.id))`,
    })
    .from(payrollSlips)
    .innerJoin(payrollRuns, and(eq(payrollRuns.id, payrollSlips.runId), eq(payrollRuns.status, 'APPROVED')))
    .innerJoin(employees, eq(employees.id, payrollSlips.employeeId))
    .where(eq(payrollSlips.employeeId, employeeId))
    .orderBy(desc(payrollRuns.month))
    .limit(36);
  return rows.map((r) => slipOf(r.s, r.e, r.month, r.paidOn));
}

const slipOf = (p: typeof payrollSlips.$inferSelect, e: typeof employees.$inferSelect, month: string, paidOn: string | null) => ({
  id: p.id,
  employeeId: e.id,
  number: e.number,
  name: e.name,
  jobTitle: e.jobTitle,
  month,
  lines: p.lines,
  gross: p.gross,
  net: p.net,
  companyInsurance: p.companyInsurance,
  method: p.method,
  bankName: p.bankName,
  bankAccount: p.bankAccount,
  paidOn,
});

const draftOf = (p: Draft, month: string) => ({
  id: null,
  employeeId: p.e.id,
  number: p.e.number,
  name: p.e.name,
  jobTitle: p.e.jobTitle,
  month,
  lines: p.lines,
  gross: p.gross,
  net: p.net,
  companyInsurance: p.companyInsurance,
  method: p.method,
  bankName: p.e.bankName,
  bankAccount: p.e.bankAccount,
  paidOn: null,
});

type Sums = Pick<PayrollRow, 'lines' | 'gross' | 'net' | 'companyInsurance' | 'method'>;
function totalsOf(rows: Sums[]): PayrollTotals {
  const sum = (of: (r: Sums) => number) => rows.reduce((n, r) => n + of(r), 0);
  const line = (kind: string) => sum((r) => r.lines.filter((l) => l.kind === kind).reduce((n, l) => n + l.amount, 0));
  return {
    people: rows.filter((r) => r.lines.length).length,
    gross: sum((r) => r.gross),
    commission: line('COMMISSION'),
    insurance: -line('INSURANCE') || 0,
    companyInsurance: sum((r) => r.companyInsurance),
    tax: -line('TAX') || 0,
    fund: -line('FUND') || 0,
    advances: -line('ADVANCE') || 0,
    net: sum((r) => r.net),
    bank: sum((r) => (r.method === 'BANK' ? r.net : 0)),
    cash: sum((r) => (r.method === 'CASH' ? r.net : 0)),
  };
}

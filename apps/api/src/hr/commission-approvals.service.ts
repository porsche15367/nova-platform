import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import { addMonths, fmtEgp, type CommissionApproval, type CommissionApprovals, type CommissionToApprove, type OwnPay } from '@nova/shared';
import type { CompanyActor } from '../auth/decorators';
import { businessDay } from '../common/time';
import { DB } from '../common/tokens';
import type { Db, DbOrTx } from '../database/db';
import { commissionApprovals } from '../database/schema';
import { ApproverService } from '../finance/approver.service';
import { BooksService } from '../finance/books.service';
import { asRefusal } from '../finance/finance.errors';
import { payrollOn } from '../finance/payroll-on';
import { owedShares } from '../finance/team-payouts.service';
import { NotificationsService } from '../notifications/notifications.service';
import { hrRefuse } from './hr.errors';

/** Shares the developer's money already covers that nobody approved yet, of people who are paid a salary here. */
export async function sharesToApprove(db: DbOrTx, companyId: string): Promise<CommissionToApprove[]> {
  const { rows } = await db.execute(sql`
    select t.*, u.name, d.unit, cl.name as client_name from (${owedShares(sql`s.company_id = ${companyId}`)}) t
      join users u on u.id = t.user_id join deals d on d.id = t.deal_id join clients cl on cl.id = d.client_id
     where t.payable > 0 and exists (select 1 from employees e where e.company_id = ${companyId} and e.user_id = t.user_id)
     order by t.earned_on, t.entry_id, u.name limit 500`);
  return rows.map((r) => ({
    id: `${r.entry_id}:${r.user_id}`,
    entryId: r.entry_id as string,
    person: { id: r.user_id as string, name: r.name as string },
    dealId: r.deal_id as string,
    unit: r.unit as string,
    clientName: r.client_name as string,
    percent: r.percent as number,
    usual: r.usual as number | null,
    amount: Number(r.amount),
    payable: Number(r.payable),
  }));
}

/** The sales team's commission on its way into a salary: approved this month, paid with the next one. */
@Injectable()
export class CommissionApprovalsService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly approver: ApproverService,
    private readonly books: BooksService,
    private readonly notify: NotificationsService,
  ) {}

  async list(a: CompanyActor): Promise<CommissionApprovals> {
    if (!(await payrollOn(this.db, a.companyId))) return { on: false, canApprove: false, waiting: [], approved: [] };
    const { approver, standIn } = await this.approver.acting(this.db, a.companyId);
    return { on: true, canApprove: a.userId === approver?.id || a.userId === standIn?.id, waiting: await sharesToApprove(this.db, a.companyId), approved: await this.approved(sql`v.company_id = ${a.companyId}`) };
  }

  /** Approved, and not in a payroll that was approved too. What is held because its deal was cancelled is left out. */
  private async approved(where: ReturnType<typeof sql>): Promise<CommissionApproval[]> {
    const { rows } = await this.db.execute(sql`
      select v.id, v.user_id, u.name, d.unit, cl.name as client_name, v.amount, v.approved_by, b.name as by_name, v.approved_on::text as approved_on, r.month
        from commission_approvals v join users u on u.id = v.user_id join users b on b.id = v.approved_by
        join commission_shares s on s.entry_id = v.entry_id and s.user_id = v.user_id join commission_parts c on c.id = s.part_id
        join deals d on d.id = c.deal_id join clients cl on cl.id = d.client_id left join payroll_runs r on r.id = v.run_id
       where ${where} and r.status is distinct from 'APPROVED' and d.finance_status <> 'CANCELLED' order by v.approved_on desc, v.id limit 500`);
    return rows.map((r) => ({
      id: r.id as string,
      person: { id: r.user_id as string, name: r.name as string },
      unit: r.unit as string,
      clientName: r.client_name as string,
      amount: Number(r.amount),
      approvedBy: { id: r.approved_by as string, name: r.by_name as string },
      approvedOn: r.approved_on as string,
      month: (r.month as string | null) ?? addMonths((r.approved_on as string).slice(0, 7), 1),
    }));
  }

  /** What the approver saw is what is approved: a share that changed since is refused. */
  async approve(a: CompanyActor, items: Array<{ entryId: string; userId: string; amount: number }>): Promise<CommissionApprovals> {
    const done = await asRefusal(() =>
      this.db.transaction(async (tx) => {
        await this.books.lock(tx, a.companyId);
        await this.approver.assertCanDecide(tx, a);
        if (!(await payrollOn(tx, a.companyId))) hrRefuse('PAY_NOT_SET');
        const now = new Map((await sharesToApprove(tx, a.companyId)).map((x) => [x.id, x]));
        const out = [];
        for (const i of [...items].sort((x, y) => x.entryId.localeCompare(y.entryId) || x.userId.localeCompare(y.userId))) {
          if (i.userId === a.userId) hrRefuse('COMMISSION_OWN');
          const x = now.get(`${i.entryId}:${i.userId}`);
          if (!x || x.payable !== i.amount) hrRefuse('COMMISSION_MOVED');
          await tx.insert(commissionApprovals).values({ companyId: a.companyId, entryId: i.entryId, userId: i.userId, amount: i.amount, approvedBy: a.userId, approvedOn: businessDay() });
          out.push(x);
        }
        return out;
      }),
    );
    const month = addMonths(businessDay().slice(0, 7), 1);
    for (const userId of new Set(done.map((x) => x.person.id))) {
      const mine = done.filter((x) => x.person.id === userId);
      const amount = mine.reduce((n, x) => n + x.payable, 0);
      await this.notify.send([userId], {
        companyId: a.companyId,
        type: 'COMMISSION_APPROVED',
        title: `Commission of EGP ${fmtEgp(amount)} approved`,
        body: `For ${mine.map((x) => x.unit).join(', ')}. It comes with your next salary.`,
        data: { myWork: true, amount, month, memo: mine.map((x) => x.unit).join(', ') },
      });
    }
    return this.list(a);
  }

  async withdraw(a: CompanyActor, id: string): Promise<CommissionApprovals> {
    await asRefusal(() =>
      this.db.transaction(async (tx) => {
        await this.books.lock(tx, a.companyId);
        await this.approver.assertCanDecide(tx, a);
        const [v] = await tx.select().from(commissionApprovals).where(and(eq(commissionApprovals.id, id), eq(commissionApprovals.companyId, a.companyId))).for('update');
        if (!v) throw new NotFoundException('Commission not found');
        if (v.runId) hrRefuse('COMMISSION_MOVED');
        await tx.delete(commissionApprovals).where(eq(commissionApprovals.id, id));
      }),
    );
    return this.list(a);
  }

  /** Someone's own commission that hasn't reached a salary, and what each part of it waits for. */
  async own(companyId: string, userId: string): Promise<OwnPay['commission']> {
    const { rows } = await this.db.execute(sql`
      select t.*, d.unit, cl.name as client_name from (${owedShares(sql`s.company_id = ${companyId} and s.user_id = ${userId}`)}) t
        join deals d on d.id = t.deal_id join clients cl on cl.id = d.client_id where d.finance_status <> 'CANCELLED' order by t.earned_on, t.entry_id limit 200`);
    const items: OwnPay['commission']['items'] = [];
    for (const r of rows) {
      const of = { unit: r.unit as string, clientName: r.client_name as string, month: null };
      const ceo = Number(r.payable);
      const developer = Number(r.amount) - Number(r.paid) - Number(r.waiting) - ceo;
      if (developer > 0) items.push({ ...of, amount: developer, state: 'DEVELOPER' });
      if (ceo) items.push({ ...of, amount: ceo, state: 'CEO' });
    }
    for (const v of await this.approved(sql`v.company_id = ${companyId} and v.user_id = ${userId}`)) items.push({ unit: v.unit, clientName: v.clientName, amount: v.amount, state: 'NEXT', month: v.month });
    const sum = (state: string) => items.filter((i) => i.state === state).reduce((n, i) => n + i.amount, 0);
    return { developer: sum('DEVELOPER'), ceo: sum('CEO'), next: sum('NEXT'), items };
  }
}

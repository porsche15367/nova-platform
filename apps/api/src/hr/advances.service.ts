import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, eq, isNotNull, isNull, sql, type SQL } from 'drizzle-orm';
import { fmtEgp, type AdvanceInput, type AdvanceItem, type NotificationItem } from '@nova/shared';
import { hasRole } from '../auth/actor';
import type { CompanyActor } from '../auth/decorators';
import { DB } from '../common/tokens';
import type { Db, DbOrTx, Tx } from '../database/db';
import { employeeAdvances, employeeLeavings, employees } from '../database/schema';
import { payrollOn } from '../finance/payroll-on';
import { PaymentsService } from '../finance/payments.service';
import { NotificationsService } from '../notifications/notifications.service';
import { OrgService } from '../org/org.service';
import { AttendanceService } from './attendance.service';
import { hrRefuse } from './hr.errors';

const LISTED = 200;

/** Money lent against a salary: asked for by the employee, agreed by HR, approved and paid like any payment, and paid back from salaries. */
@Injectable()
export class AdvancesService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly payments: PaymentsService,
    private readonly attendance: AttendanceService,
    private readonly org: OrgService,
    private readonly notify: NotificationsService,
  ) {}

  private async rows(where: SQL): Promise<AdvanceItem[]> {
    const { rows } = await this.db.execute(sql`
      select a.id, a.employee_id, e.name, a.amount, a.months, a.reason, a.status, a.created_at, a.decided_by, u.name as decider, a.note,
             p.id as pay_id, p.number, p.status as pay_status, p.paid_on::text as paid_on,
             a.amount - coalesce((select sum(r.amount) from advance_repayments r where r.advance_id = a.id), 0) as left
        from employee_advances a join employees e on e.id = a.employee_id left join users u on u.id = a.decided_by
        left join finance_payments p on p.advance_id = a.id and p.status <> 'CANCELLED' and (p.status = 'REJECTED' or finance_payment_live(p.id))
       where ${where} order by a.created_at desc limit ${LISTED}`);
    return rows.map((r) => ({
      id: r.id as string,
      employeeId: r.employee_id as string,
      name: r.name as string,
      amount: Number(r.amount),
      months: r.months as number,
      reason: r.reason as string,
      status: r.status as AdvanceItem['status'],
      askedAt: new Date(r.created_at as string).toISOString(),
      decidedBy: r.decided_by ? { id: r.decided_by as string, name: r.decider as string } : null,
      note: r.note as string | null,
      payment: r.pay_id ? { id: r.pay_id as string, number: Number(r.number), status: r.pay_status as NonNullable<AdvanceItem['payment']>['status'], paidOn: r.paid_on as string | null } : null,
      left: r.pay_status === 'PAID' ? Number(r.left) : 0,
    }));
  }

  /** What waits for HR or the accountant, and what is still being paid back. */
  async list(a: CompanyActor): Promise<AdvanceItem[]> {
    return (await this.rows(sql`a.company_id = ${a.companyId} and a.status in ('ASKED', 'AGREED')`)).filter((x) => x.status === 'ASKED' || x.payment?.status !== 'PAID' || x.left > 0);
  }

  async ofEmployee(companyId: string, employeeId: string): Promise<AdvanceItem[]> {
    return this.rows(sql`a.company_id = ${companyId} and a.employee_id = ${employeeId}`);
  }

  async ask(a: CompanyActor, b: AdvanceInput) {
    const e = await this.db.transaction(async (tx) => {
      const [e] = await tx.select().from(employees).where(and(eq(employees.companyId, a.companyId), eq(employees.userId, a.userId), isNull(employees.leftOn))).for('update');
      if (!e) hrRefuse('NO_FILE');
      if (!(await payrollOn(tx, a.companyId))) hrRefuse('PAY_NOT_SET');
      await this.assertPaid(tx, e);
      const [waiting] = await tx.select({ id: employeeAdvances.id }).from(employeeAdvances).where(and(eq(employeeAdvances.employeeId, e.id), eq(employeeAdvances.status, 'ASKED')));
      if (waiting) hrRefuse('ADVANCE_WAITING');
      await tx.insert(employeeAdvances).values({ companyId: a.companyId, employeeId: e.id, ...b, askedBy: a.userId });
      return e;
    });
    await this.tell(a, await this.attendance.deciders(a.companyId, a.userId), 'ADVANCE_ASKED', `${e.name} asks for an advance`, `EGP ${fmtEgp(b.amount)}: ${b.reason}`, { name: e.name, amount: b.amount, reason: b.reason });
    return { ok: true };
  }

  /** An advance comes back out of salaries, so nobody gets one after their last salary was sent. */
  private async assertPaid(db: DbOrTx, e: typeof employees.$inferSelect) {
    if (e.leftOn) hrRefuse('HAS_LEFT');
    const [settled] = await db.select({ id: employeeLeavings.id }).from(employeeLeavings).where(and(eq(employeeLeavings.employeeId, e.id), eq(employeeLeavings.status, 'ACCEPTED'), isNotNull(employeeLeavings.settledRunId))).limit(1);
    if (settled) hrRefuse('HAS_LEFT');
  }

  private async lock(tx: Tx, a: CompanyActor, id: string) {
    const [x] = await tx.select().from(employeeAdvances).where(and(eq(employeeAdvances.id, id), eq(employeeAdvances.companyId, a.companyId))).for('update');
    if (!x) throw new NotFoundException('Advance not found');
    const [e] = await tx.select().from(employees).where(eq(employees.id, x.employeeId));
    return { x, e };
  }

  async decide(a: CompanyActor, id: string, b: { approve: boolean; months?: number; note: string | null }) {
    const { x, e } = await this.db.transaction(async (tx) => {
      const { x, e } = await this.lock(tx, a, id);
      if (x.status !== 'ASKED') hrRefuse('ADVANCE_MOVED');
      if (e.userId === a.userId) hrRefuse('OWN_FILE');
      if (b.approve) await this.assertPaid(tx, e);
      const months = b.months ?? x.months;
      await tx.update(employeeAdvances).set({ status: b.approve ? 'AGREED' : 'REJECTED', months, decidedBy: a.userId, decidedAt: new Date(), note: b.note }).where(eq(employeeAdvances.id, id));
      return { x, e };
    });
    const facts = { name: e.name, amount: x.amount };
    if (e.userId)
      await this.tell(a, [e.userId], b.approve ? 'ADVANCE_AGREED' : 'ADVANCE_REJECTED', b.approve ? 'Your advance is agreed' : 'Your advance was not agreed', b.note ?? `EGP ${fmtEgp(x.amount)}`, { ...facts, reason: b.note, myWork: true });
    if (b.approve) await this.tell(a, (await this.org.membersByRole(a.companyId, ['FINANCE'])).map((m) => m.userId), 'ADVANCE_TO_PAY', `An advance to pay ${e.name}`, `EGP ${fmtEgp(x.amount)}. HR agreed to it.`, facts);
    return { ok: true };
  }

  /** By the employee before HR answers, or by HR before the money is on its way. */
  async cancel(a: CompanyActor, id: string) {
    await this.db.transaction(async (tx) => {
      const { x, e } = await this.lock(tx, a, id);
      if (e.userId !== a.userId && !hasRole(a, 'CEO', 'HR')) throw new NotFoundException('Advance not found');
      const mine = e.userId === a.userId && !hasRole(a, 'CEO', 'HR');
      if (x.status !== 'ASKED' && (mine || x.status !== 'AGREED')) hrRefuse('ADVANCE_MOVED');
      const { rows } = await tx.execute(sql`select 1 from finance_payments p where p.advance_id = ${id} and p.status <> 'CANCELLED' and (p.status = 'REJECTED' or finance_payment_live(p.id)) limit 1`);
      if (rows.length) hrRefuse('ADVANCE_PAID');
      await tx.update(employeeAdvances).set({ status: 'CANCELLED' }).where(eq(employeeAdvances.id, id));
    });
    return { ok: true };
  }

  /** The accountant prepares the payment, which then needs approval like any other. */
  async pay(a: CompanyActor, id: string, b: { moneyAccountId: string; memo: string }) {
    const [x] = await this.db.select({ amount: employeeAdvances.amount, e: employees }).from(employeeAdvances).innerJoin(employees, eq(employees.id, employeeAdvances.employeeId)).where(and(eq(employeeAdvances.id, id), eq(employeeAdvances.companyId, a.companyId)));
    if (!x) throw new NotFoundException('Advance not found');
    await this.assertPaid(this.db, x.e);
    const { rows } = await this.db.execute(sql`select 1 from finance_payments where advance_id = ${id} and status <> 'CANCELLED' limit 1`);
    if (rows.length) hrRefuse('ADVANCE_PAID');
    return this.payments.create(a, { payee: '', memo: b.memo, moneyAccountId: b.moneyAccountId, alreadyPaid: false, advanceId: id, lines: [] });
  }

  private async tell(a: CompanyActor, ids: string[], type: NotificationItem['type'], title: string, body: string, data: Record<string, unknown>) {
    const to = ids.filter((id) => id !== a.userId);
    if (to.length) await this.notify.send(to, { companyId: a.companyId, type, title, body, data: { ...data, by: a.name } });
  }
}

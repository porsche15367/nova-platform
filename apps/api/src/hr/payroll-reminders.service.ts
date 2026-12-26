import { Inject, Injectable } from '@nestjs/common';
import { and, eq, gt, inArray, sql } from 'drizzle-orm';
import { fmtEgp, monthEnd, REMIND_HOUR } from '@nova/shared';
import { addDays, businessDay, businessTime } from '../common/time';
import { DB } from '../common/tokens';
import type { Db } from '../database/db';
import { notifications, payrollRuns, payrollSettings } from '../database/schema';
import { ApproverService } from '../finance/approver.service';
import { NotificationsService } from '../notifications/notifications.service';
import { OrgService } from '../org/org.service';
import { sharesToApprove } from './commission-approvals.service';

/** HR hears this many days before salaries are due. */
const AHEAD = 3;
/** The approver hears about waiting commission again after this many days. */
const AGAIN_DAYS = 3;

/** Tells people when salaries are due, when commission waits for approval, and when their salary was paid. */
@Injectable()
export class PayrollReminders {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly approver: ApproverService,
    private readonly org: OrgService,
    private readonly notify: NotificationsService,
  ) {}

  async sweep(now = new Date()) {
    await this.paid(now);
    if (Number(businessTime(now).slice(0, 2)) < REMIND_HOUR) return;
    for (const s of await this.db.select().from(payrollSettings)) {
      await this.due(s, now);
      await this.commission(s.companyId, now);
    }
  }

  /** The employee, once the payment their salary is in was marked paid. */
  private async paid(now: Date) {
    const { rows } = await this.db.execute(sql`
      update payroll_slips p set told_at = ${now.toISOString()}::timestamptz from payroll_runs r, employees e, finance_payments f
       where p.told_at is null and p.net > 0 and r.id = p.run_id and r.status = 'APPROVED' and e.id = p.employee_id
         and f.payroll_run_id = r.id and f.pay_method = p.method and f.status = 'PAID' and finance_payment_live(f.id)
      returning p.company_id, e.user_id, p.net, r.month`);
    for (const r of rows) {
      if (!r.user_id) continue;
      const [amount, month] = [Number(r.net), r.month as string];
      await this.notify.send([r.user_id as string], { companyId: r.company_id as string, type: 'SALARY_PAID', title: 'Your salary was paid', body: `EGP ${fmtEgp(amount)}.`, data: { myWork: true, amount, month } });
    }
  }

  private async due(s: typeof payrollSettings.$inferSelect, now: Date) {
    const today = businessDay(now);
    const month = today.slice(0, 7);
    if (month < s.firstMonth || s.remindedFor === month) return;
    const end = monthEnd(month);
    const day = [`${month}-${String(s.payDay).padStart(2, '0')}`, end].sort()[0];
    if (today < addDays(day, -AHEAD)) return;
    // The claim keeps two workers from telling HR twice.
    const claimed = await this.db
      .update(payrollSettings)
      .set({ remindedFor: month })
      .where(and(eq(payrollSettings.companyId, s.companyId), sql`${payrollSettings.remindedFor} is distinct from ${month}`))
      .returning({ id: payrollSettings.companyId });
    if (!claimed.length) return;
    const [run] = await this.db.select({ status: payrollRuns.status }).from(payrollRuns).where(and(eq(payrollRuns.companyId, s.companyId), eq(payrollRuns.month, month)));
    if (run && run.status !== 'DRAFT') return;
    const hr = (await this.org.membersByRole(s.companyId, ['HR'])).map((m) => m.userId);
    const to = hr.length ? hr : (await this.org.membersByRole(s.companyId, ['FINANCE'])).map((m) => m.userId);
    await this.notify.send(to, { companyId: s.companyId, type: 'PAYROLL_DUE', title: 'Salaries are due soon', body: `They are paid on ${day}. Check them and send them for approval.`, data: { month, day } });
  }

  private async commission(companyId: string, now: Date) {
    const waiting = await sharesToApprove(this.db, companyId);
    if (!waiting.length) return;
    const { approver, standIn } = await this.approver.acting(this.db, companyId);
    const people = [approver?.id, standIn?.id].filter((x): x is string => !!x);
    if (!people.length) return;
    const told = await this.db
      .select({ userId: notifications.userId })
      .from(notifications)
      .where(and(inArray(notifications.userId, people), eq(notifications.companyId, companyId), eq(notifications.type, 'SHARE_TO_APPROVE'), gt(notifications.createdAt, new Date(now.getTime() - AGAIN_DAYS * 86_400_000))));
    const seen = new Set(told.map((t) => t.userId));
    const amount = waiting.reduce((n, x) => n + x.payable, 0);
    await this.notify.send(people.filter((p) => !seen.has(p)), {
      companyId,
      type: 'SHARE_TO_APPROVE',
      title: 'Commission of the sales team to approve',
      body: `EGP ${fmtEgp(amount)} can go into the next salaries.`,
      data: { amount, name: String(new Set(waiting.map((x) => x.person.id)).size) },
    });
  }
}

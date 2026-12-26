import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, desc, eq, sql, type SQL } from 'drizzle-orm';
import type { OwedShare, PaidShare, TeamMemberOwed, TeamOwed, TeamOwedList } from '@nova/shared';
import type { CompanyActor } from '../auth/decorators';
import { DB } from '../common/tokens';
import type { Db, Tx } from '../database/db';
import { financePayments, memberships, users } from '../database/schema';
import { refuse } from './finance.errors';

/** Shares in the books that aren't fully paid, with what can be paid of each now. What was approved for a salary waits until that payroll is approved. */
export const owedShares = (where: SQL) => sql`
  select s.entry_id, s.user_id, s.percent, s.usual, s.amount, c.deal_id, c.position, c.earned_on, p.paid + g.paid as paid, p.waiting + g.waiting as waiting,
         greatest(0, team_share_released(s.entry_id, s.user_id) - p.paid - p.waiting - g.paid - g.waiting) as payable
    from commission_shares s join commission_parts c on c.id = s.part_id
    cross join lateral (select coalesce(sum(x.amount) filter (where f.status = 'PAID'), 0)::bigint as paid, coalesce(sum(x.amount) filter (where f.status <> 'PAID'), 0)::bigint as waiting
      from team_payouts x join finance_payments f on f.id = x.payment_id where x.entry_id = s.entry_id and x.user_id = s.user_id and finance_payment_live(f.id)) p
    cross join lateral (select coalesce(sum(v.amount) filter (where r.status = 'APPROVED'), 0)::bigint as paid, coalesce(sum(v.amount) filter (where r.status is distinct from 'APPROVED'), 0)::bigint as waiting
      from commission_approvals v left join payroll_runs r on r.id = v.run_id where v.entry_id = s.entry_id and v.user_id = s.user_id) g
   where ${where} and p.paid + g.paid < s.amount and not exists (select 1 from finance_entries u where u.reverses_entry_id = s.entry_id and u.status = 'POSTED')`;

const sums = sql`sum(t.amount - t.paid) as owed, sum(t.payable) as payable, sum(t.waiting) as waiting`;
const PAYMENTS = 50;

/** What each person of the sales team is owed, and the payments that pay them. */
@Injectable()
export class TeamPayoutsService {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** Whoever can be paid now comes first. */
  async list(a: CompanyActor): Promise<TeamOwedList> {
    const { rows } = await this.db.execute(sql`select t.user_id, u.name, ${sums} from (${owedShares(sql`s.company_id = ${a.companyId}`)}) t join users u on u.id = t.user_id group by t.user_id, u.name order by payable desc, owed desc, u.name limit 1000`);
    return { people: rows.map((r) => ({ id: r.user_id as string, ...toOwed(r) })), extra: await this.extra(this.db, a.companyId) };
  }

  async person(a: CompanyActor, userId: string): Promise<TeamMemberOwed> {
    const [u] = await this.db.select({ name: users.name }).from(users).innerJoin(memberships, eq(memberships.userId, users.id)).where(and(eq(users.id, userId), eq(memberships.companyId, a.companyId))).limit(1);
    if (!u) throw new NotFoundException('Person not found');
    const { rows } = await this.db.execute(sql`
      select t.*, d.unit, d.project, d.developer, cl.name as client_name from (${owedShares(sql`s.company_id = ${a.companyId} and s.user_id = ${userId}`)}) t
        join deals d on d.id = t.deal_id join clients cl on cl.id = d.client_id order by t.payable = 0, t.earned_on, t.entry_id limit 500`);
    const shares = rows.map(
      (r): OwedShare => ({
        id: r.entry_id as string,
        dealId: r.deal_id as string,
        unit: r.unit as string,
        project: r.project as string | null,
        developer: r.developer as string | null,
        clientName: r.client_name as string,
        position: r.position as number,
        percent: r.percent as number,
        usual: r.usual as number | null,
        amount: Number(r.amount),
        paid: Number(r.paid),
        waiting: Number(r.waiting),
        payable: Number(r.payable),
      }),
    );
    const payments = await this.db
      .select({ id: financePayments.id, number: financePayments.number, status: financePayments.status, paidOn: financePayments.paidOn, amount: financePayments.amount })
      .from(financePayments)
      .where(and(eq(financePayments.companyId, a.companyId), eq(financePayments.teamUserId, userId)))
      .orderBy(desc(financePayments.number))
      .limit(PAYMENTS);
    const sum = (of: (s: OwedShare) => number) => shares.reduce((n, s) => n + of(s), 0);
    return { id: userId, name: u.name, owed: sum((s) => s.amount - s.paid), payable: sum((s) => s.payable), waiting: sum((s) => s.waiting), shares, payments };
  }

  /** The shares inside one payment, for whoever approves it. */
  async ofPayment(paymentId: string): Promise<{ id: string; name: string; shares: PaidShare[] } | null> {
    const { rows } = await this.db.execute(sql`
      select x.entry_id, x.amount as paying, s.percent, s.usual, s.amount, c.deal_id, c.position, d.unit, cl.name as client_name, u.id as user_id, u.name
        from team_payouts x join commission_shares s on s.entry_id = x.entry_id and s.user_id = x.user_id join commission_parts c on c.id = s.part_id
        join deals d on d.id = c.deal_id join clients cl on cl.id = d.client_id join users u on u.id = x.user_id
       where x.payment_id = ${paymentId} order by c.earned_on, x.entry_id`);
    if (!rows.length) return null;
    return {
      id: rows[0].user_id as string,
      name: rows[0].name as string,
      shares: rows.map((r) => ({
        id: r.entry_id as string,
        dealId: r.deal_id as string,
        unit: r.unit as string,
        clientName: r.client_name as string,
        position: r.position as number,
        percent: r.percent as number,
        usual: r.usual as number | null,
        amount: Number(r.amount),
        paying: Number(r.paying),
      })),
    };
  }

  /** Who is paid, and the unit of each share. */
  async payee(tx: Tx, companyId: string, userId: string, entryIds: string[]): Promise<{ name: string; units: Map<string, string> }> {
    const { rows } = await tx.execute(sql`
      select s.entry_id, d.unit, u.name from commission_shares s join commission_parts c on c.id = s.part_id join deals d on d.id = c.deal_id join users u on u.id = s.user_id
       where s.company_id = ${companyId} and s.user_id = ${userId} and s.entry_id in (${sql.join(entryIds.map((id) => sql`${id}`), sql`, `)})`);
    if (!rows[0]) refuse('SHARE_STATE');
    return { name: rows[0].name as string, units: new Map(rows.map((r) => [r.entry_id as string, r.unit as string])) };
  }

  /** What the account holds beyond the shares recorded in Nova. Only this can be paid without naming a share. */
  private async extra(db: Db | Tx, companyId: string): Promise<number> {
    const { rows } = await db.execute(sql`
      select coalesce((select sum(t.credit - t.debit) from finance_month_totals t join finance_accounts x on x.id = t.account_id where t.company_id = ${companyId} and x.purpose = 'TEAM_OWED'), 0)
             - coalesce((select sum(t.amount - t.paid) from (${owedShares(sql`s.company_id = ${companyId}`)}) t), 0) as extra`);
    return Number(rows[0].extra);
  }

  /** Refuses paying the team's account more than that extra. Lines on other accounts are let through. */
  async assertExtra(tx: Tx, companyId: string, lines: Array<{ accountId: string; amount: number }>) {
    if (!lines.length) return;
    const { rows } = await tx.execute(sql`select id from finance_accounts where company_id = ${companyId} and purpose = 'TEAM_OWED'`);
    const amount = lines.filter((l) => l.accountId === rows[0]?.id).reduce((n, l) => n + l.amount, 0);
    if (amount && amount > (await this.extra(tx, companyId))) refuse('TEAM_ACCOUNT');
  }
}

const toOwed = (r: Record<string, unknown>): Omit<TeamOwed, 'id'> => ({ name: r.name as string, owed: Number(r.owed), payable: Number(r.payable), waiting: Number(r.waiting) });

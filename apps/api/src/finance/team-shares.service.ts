import { ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, eq, isNull, sql, type SQL } from 'drizzle-orm';
import { fmtPercent, SHARE_ROLES, shareOf, type RateChange, type RateInput, type ShareRole, type TeamMember, type TeamRates } from '@nova/shared';
import { hasRole } from '../auth/actor';
import type { CompanyActor } from '../auth/decorators';
import { businessDay } from '../common/time';
import { DB } from '../common/tokens';
import { env } from '../config/env';
import type { Db, DbOrTx, Tx } from '../database/db';
import { commissionRates, deals, memberships, users } from '../database/schema';
import { NotificationsService } from '../notifications/notifications.service';
import { OrgService } from '../org/org.service';
import { BooksService } from './books.service';
import { EntriesService } from './entries.service';
import { refuse } from './finance.errors';

/** The approved change in force on a day, by when it starts and then by when it was approved. */
const inForce = (target: SQL, day: SQL) => sql`(select r.percent from commission_rates r where r.status = 'APPROVED' and r.deal_id is null and ${target} and r.starts_on <= ${day} order by r.starts_on desc, r.decided_at desc limit 1)`;
const HISTORY = 50;

/** Remembers who sold each done deal and who was above them. Someone with two places in it keeps the one nearest the sale. */
export async function rememberTeams(db: Db, companyId?: string) {
  const head = (role: ShareRole, unit: SQL) => sql`select d.id, d.company_id, m.user_id, ${role}::role as role, ${SHARE_ROLES.indexOf(role)}::int as rank, m.created_at from d join memberships m on m.company_id = d.company_id and m.role = ${role} and m.is_active and m.org_unit_id = ${unit}`;
  await db.execute(sql`
    with d as (select x.*, (select u.parent_id from org_units u where u.id = x.sales_unit_id) as department_id from deals x
                where x.kind = 'DONE_DEAL' and ${companyId ? sql`x.company_id = ${companyId}` : sql`true`} and not exists (select 1 from deal_team t where t.deal_id = x.id) limit 1000),
    who as (select d.id, d.company_id, d.salesman_id as user_id, 'SALESMAN'::role as role, 0 as rank, d.created_at from d
      union all ${head('TEAM_LEADER', sql`d.team_id`)} union all ${head('SALES_MANAGER', sql`d.sales_unit_id`)} union all ${head('DIRECTOR', sql`d.department_id`)}
      union all select d.id, d.company_id, m.user_id, 'GM'::role, 4, m.created_at from d join memberships m on m.company_id = d.company_id and m.role = 'GM' and m.is_active),
    once as (select distinct on (id, user_id) * from who order by id, user_id, rank)
    insert into deal_team (deal_id, company_id, user_id, role) select distinct on (id, role) id, company_id, user_id, role from once order by id, role, created_at, user_id
    on conflict do nothing`);
}

/** What the team earns of each commission: the percentages, who decides them, and the entries they make. */
@Injectable()
export class TeamSharesService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly books: BooksService,
    private readonly entries: EntriesService,
    private readonly org: OrgService,
    private readonly notify: NotificationsService,
  ) {}

  /** Everyone on a deal with the percentage in force: the deal's own, or else the person's, or else their role's. */
  async team(dealId: string, db: DbOrTx = this.db): Promise<TeamMember[]> {
    const day = sql`(d.created_at at time zone ${env().BUSINESS_TZ})::date`;
    const { rows } = await db.execute(sql`
      select t.user_id, t.role, u.name,
             (select r.percent from commission_rates r where r.status = 'APPROVED' and r.deal_id = d.id and r.user_id = t.user_id order by r.decided_at desc limit 1) as own_deal,
             ${inForce(sql`r.company_id = d.company_id and r.user_id = t.user_id`, day)} as own,
             ${inForce(sql`r.company_id = d.company_id and r.role = t.role`, day)} as usual
        from deal_team t join deals d on d.id = t.deal_id join users u on u.id = t.user_id where t.deal_id = ${dealId} order by t.role`);
    const order = (r: unknown) => SHARE_ROLES.indexOf(r as ShareRole);
    return rows
      .sort((x, y) => order(x.role) - order(y.role))
      .map((r) => {
        const [deal, person, usual] = [r.own_deal, r.own, r.usual] as Array<number | null>;
        const percent = deal ?? person ?? usual;
        return {
          userId: r.user_id as string,
          name: r.name as string,
          role: r.role as ShareRole,
          percent,
          from: deal !== null ? 'DEAL' : person !== null ? 'PERSON' : usual !== null ? 'ROLE' : null,
          usual: usual !== percent ? usual : null,
        };
      });
  }

  /**
   * Books the team's share of an earned part. With `quiet`, a deal where nobody gets anything or someone has no
   * percentage yet is left for later instead of refused.
   */
  async book(tx: Tx, a: CompanyActor, p: { partId: string; dealId: string; amount: number; date: string; memo: string }, quiet = false) {
    const team = await this.team(p.dealId, tx);
    if (!team.length || team.some((m) => m.percent === null)) return quiet ? undefined : refuse('SHARE_NOT_SET');
    if (team.reduce((n, m) => n + m.percent!, 0) > 10_000) return quiet ? undefined : refuse('SHARE_OVER');
    const people = team.map((m) => ({ userId: m.userId, role: m.role, percent: m.percent!, usual: m.usual, amount: shareOf(p.amount, m.percent!) })).filter((m) => m.amount > 0);
    if (!people.length) return quiet ? undefined : refuse('SHARE_NOT_SET');
    const total = people.reduce((n, m) => n + m.amount, 0);
    await this.entries.bookShare(tx, a, {
      partId: p.partId,
      date: p.date,
      memo: p.memo,
      people,
      lines: [
        { accountId: await this.books.accountFor(tx, a.companyId, 'TEAM_COST'), amount: total },
        { accountId: await this.books.accountFor(tx, a.companyId, 'TEAM_OWED'), amount: -total },
      ],
    });
  }

  // ---------- percentages ----------

  private async changes(where: SQL, limit: number): Promise<RateChange[]> {
    const { rows } = await this.db.execute(sql`
      select r.*, r.starts_on::text as starts_on, p.name as person, d.unit, cl.name as client_name, b.name as by_name, x.name as decided_name
        from commission_rates r left join users p on p.id = r.user_id left join deals d on d.id = r.deal_id left join clients cl on cl.id = d.client_id
        join users b on b.id = r.proposed_by left join users x on x.id = r.decided_by
       where ${where} order by coalesce(r.decided_at, r.created_at) desc, r.id limit ${limit}`);
    const at = (v: unknown) => new Date(v as string).toISOString();
    return rows.map((r) => ({
      id: r.id as string,
      role: r.role as ShareRole | null,
      person: r.user_id ? { id: r.user_id as string, name: r.person as string } : null,
      deal: r.deal_id ? { id: r.deal_id as string, unit: r.unit as string, clientName: r.client_name as string } : null,
      percent: r.percent as number | null,
      was: r.was as number | null,
      startsOn: r.starts_on as string | null,
      reason: r.reason as string,
      status: r.status as RateChange['status'],
      proposedByName: r.by_name as string,
      proposedAt: at(r.created_at),
      decidedByName: r.decided_name as string | null,
      decidedAt: r.decided_at ? at(r.decided_at) : null,
    }));
  }

  async rates(a: CompanyActor): Promise<TeamRates> {
    const today = businessDay();
    const latest = (col: SQL) => sql`select distinct on (${col}) ${col} as target, r.percent, r.starts_on::text as starts_on from commission_rates r
       where r.company_id = ${a.companyId} and r.status = 'APPROVED' and r.deal_id is null and ${col} is not null and r.starts_on <= ${today} order by ${col}, r.starts_on desc, r.decided_at desc`;
    const [roles, people, pending, history, everyone] = await Promise.all([
      this.db.execute(latest(sql`r.role`)),
      this.db.execute(sql`select l.*, u.name from (${latest(sql`r.user_id`)}) l join users u on u.id = l.target where l.percent is not null order by u.name`),
      this.changes(sql`r.company_id = ${a.companyId} and r.status = 'PENDING'`, 200),
      this.changes(sql`r.company_id = ${a.companyId} and r.status in ('APPROVED', 'REJECTED')`, HISTORY),
      this.db.execute(sql`select distinct on (u.name, u.id) u.id, u.name, m.role from memberships m join users u on u.id = m.user_id
         where m.company_id = ${a.companyId} and m.is_active and u.is_active and m.role::text in (${sql.join(SHARE_ROLES.map((r) => sql`${r}`), sql`, `)}) order by u.name, u.id limit 1000`),
    ]);
    return {
      roles: SHARE_ROLES.map((role) => {
        const r = roles.rows.find((x) => x.target === role);
        return { role, percent: (r?.percent as number | null | undefined) ?? null, startsOn: (r?.starts_on as string | undefined) ?? null };
      }),
      people: people.rows.map((r) => ({ id: r.target as string, name: r.name as string, percent: r.percent as number, startsOn: r.starts_on as string })),
      pending,
      history,
      everyone: everyone.rows as unknown as TeamRates['everyone'],
    };
  }

  /** The CEO's change counts at once. The GM's waits for the CEO, and the old percentage stays until then. */
  async change(a: CompanyActor, b: RateInput): Promise<{ status: 'APPROVED' | 'PENDING' }> {
    const ceo = hasRole(a, 'CEO');
    if (!ceo && !hasRole(a, 'GM')) throw new ForbiddenException('Only the CEO or the GM can change a percentage');
    const status = ceo ? 'APPROVED' : 'PENDING';
    const target = and(
      eq(commissionRates.companyId, a.companyId),
      b.role ? eq(commissionRates.role, b.role) : eq(commissionRates.userId, b.userId!),
      b.dealId ? eq(commissionRates.dealId, b.dealId) : isNull(commissionRates.dealId),
    );
    const who = await this.db.transaction(async (tx) => {
      // One change at a time for a company, so two for the same person can't both wait.
      await this.books.lock(tx, a.companyId);
      let name = '';
      let was: number | null = null;
      let unit = '';
      if (b.dealId) {
        const [d] = await tx.select({ unit: deals.unit }).from(deals).where(and(eq(deals.id, b.dealId), eq(deals.companyId, a.companyId)));
        const m = d && (await this.team(b.dealId, tx)).find((x) => x.userId === b.userId);
        if (!m) throw new NotFoundException('This person is not on the deal');
        [name, was, unit] = [m.name, m.percent, d.unit];
      } else {
        const day = sql`${b.startsOn}::date`;
        const on = b.role ? sql`r.role = ${b.role}` : sql`r.user_id = ${b.userId}`;
        was = (await tx.execute(sql`select ${inForce(sql`r.company_id = ${a.companyId} and ${on}`, day)} as was`)).rows[0].was as number | null;
        if (b.userId) {
          const [u] = await tx.select({ name: users.name }).from(users).innerJoin(memberships, eq(memberships.userId, users.id)).where(and(eq(users.id, b.userId), eq(memberships.companyId, a.companyId))).limit(1);
          if (!u) throw new NotFoundException('Person not found');
          name = u.name;
        }
      }
      await tx.update(commissionRates).set({ status: 'REPLACED' }).where(and(target, eq(commissionRates.status, 'PENDING')));
      await tx.insert(commissionRates).values({
        companyId: a.companyId,
        role: b.role,
        userId: b.userId,
        dealId: b.dealId,
        percent: b.percent,
        was,
        startsOn: b.dealId ? null : b.startsOn,
        reason: b.reason,
        status,
        proposedBy: a.userId,
        ...(ceo ? { decidedBy: a.userId, decidedAt: new Date() } : {}),
      });
      await this.books.log(tx, a, ceo ? 'RATE_SET' : 'RATE_PROPOSED', this.facts({ role: b.role ?? null, name, unit, percent: b.percent, reason: b.reason }));
      return { name, unit };
    });
    if (!ceo) await this.tell(await this.org.ceoIds(), a, 'RATE_TO_APPROVE', this.facts({ role: b.role ?? null, ...who, percent: b.percent, reason: b.reason }));
    return { status };
  }

  /** Only the CEO decides. Someone standing in for payments can't. */
  async decide(a: CompanyActor, id: string, b: { approve: boolean }): Promise<{ ok: true }> {
    if (!hasRole(a, 'CEO')) throw new ForbiddenException('Only the CEO decides a percentage');
    const r = await this.db.transaction(async (tx) => {
      const [x] = await tx.select().from(commissionRates).where(and(eq(commissionRates.id, id), eq(commissionRates.companyId, a.companyId))).for('update');
      if (!x) throw new NotFoundException('Change not found');
      if (x.status !== 'PENDING') refuse('SHARE_STATE');
      await tx.update(commissionRates).set({ status: b.approve ? 'APPROVED' : 'REJECTED', decidedBy: a.userId, decidedAt: new Date() }).where(eq(commissionRates.id, id));
      const [u] = x.userId ? await tx.select({ name: users.name }).from(users).where(eq(users.id, x.userId)) : [];
      const [d] = x.dealId ? await tx.select({ unit: deals.unit }).from(deals).where(eq(deals.id, x.dealId)) : [];
      const facts = this.facts({ role: x.role, name: u?.name ?? '', unit: d?.unit ?? '', percent: x.percent, reason: x.reason });
      await this.books.log(tx, a, b.approve ? 'RATE_SET' : 'RATE_REJECTED', facts);
      return { to: x.proposedBy, facts };
    });
    await this.tell([r.to], a, b.approve ? 'RATE_APPROVED' : 'RATE_REJECTED', r.facts);
    return { ok: true };
  }

  /** The words for a change. The reader's app names the role and the "back to usual" in their language. */
  private facts(x: { role: ShareRole | null; name: string; unit: string; percent: number | null; reason: string }) {
    return { ...(x.role ? { shareRole: x.role } : { name: x.name }), ...(x.unit ? { unit: x.unit } : {}), percent: x.percent === null ? '–' : `${fmtPercent(x.percent)}%`, reason: x.reason };
  }

  private async tell(to: string[], a: CompanyActor, type: 'RATE_TO_APPROVE' | 'RATE_APPROVED' | 'RATE_REJECTED', facts: Record<string, string>) {
    const title = { RATE_TO_APPROVE: 'A commission percentage to approve', RATE_APPROVED: 'The percentage was approved', RATE_REJECTED: 'The percentage was rejected' }[type];
    await this.notify.send(to, { companyId: a.companyId, type, title, body: `${facts.name ?? facts.shareRole}: ${facts.percent}. ${facts.reason}`, data: facts });
  }
}

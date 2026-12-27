import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, eq, ilike, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import { auditChanges, SALES_ROLES, type HandoverChoice, type HandoverPlan, type OrgUnitKind, type Page, type Role } from '@nova/shared';
import { logAudit, logLoginChange } from '../audit/audit';
import { DB } from '../common/tokens';
import { keyset, STRUCTURE_MAX, warnIfCapped, type Key } from '../common/page';
import type { Db, DbOrTx, Tx } from '../database/db';
import { companies, leads, memberships, orgUnits, sectors, sessions, users } from '../database/schema';
import { LiveSockets } from '../redis/live-sockets';
import { hashPassword } from '../auth/password';
import { hasRole, type Actor } from '../auth/actor';
import type { CompanyActor } from '../auth/decorators';
import { assertEmployed, assertMayWork, fileForLogin, keepsFiles, linkLogin, renameFiles } from '../hr/employment';
import { askWhoTakesThem, nothingAfter, type AfterCommit, type Leaving, type LeavingHandler, type StaffHandler } from './leaving';

export interface PlacedMember {
  userId: string;
  name: string;
  role: Role;
  orgUnitId: string;
}

/** Where a person sits in the sales chain for one company. */
export interface ChainPosition {
  role: Role;
  orgUnitId: string;
  teamId: string | null;
  salesUnitId: string | null;
  teamLeaderId: string | null;
  salesManagerId: string | null;
}

const PEOPLE_KEYS: Key[] = [
  { col: users.name, dir: 'asc', cast: 'text' },
  { col: users.id, dir: 'asc', cast: 'uuid' },
];

@Injectable()
export class OrgService {
  private leaving?: LeavingHandler;
  private staffChanged: StaffHandler = async () => {};

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly live: LiveSockets,
  ) {}

  /** The sales module passes on open leads when someone leaves. Without it, there is nothing to pass on. */
  onLeaving(handler: LeavingHandler) {
    this.leaving = handler;
  }

  /** HR follows people who change role or can't work any more. */
  onStaffChange(handler: StaffHandler) {
    this.staffChanged = handler;
  }

  // ---------- reads used by the sales module ----------

  async unit(companyId: string, id: string, db: DbOrTx = this.db) {
    const [u] = await db
      .select()
      .from(orgUnits)
      .where(and(eq(orgUnits.id, id), eq(orgUnits.companyId, companyId)));
    return u ?? null;
  }

  async membersOf(companyId: string, unitIds: string[], roles: Role[], db: DbOrTx = this.db): Promise<PlacedMember[]> {
    if (!unitIds.length) return [];
    return db
      .select({ userId: users.id, name: users.name, role: memberships.role, orgUnitId: memberships.orgUnitId })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(
        and(
          eq(memberships.companyId, companyId),
          inArray(memberships.orgUnitId, unitIds),
          inArray(memberships.role, roles),
          eq(memberships.isActive, true),
          eq(users.isActive, true),
        ),
      );
  }

  async membersByRole(companyId: string, roles: Role[], db: DbOrTx = this.db): Promise<PlacedMember[]> {
    return db
      .select({ userId: users.id, name: users.name, role: memberships.role, orgUnitId: memberships.orgUnitId })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(
        and(
          eq(memberships.companyId, companyId),
          inArray(memberships.role, roles),
          eq(memberships.isActive, true),
          eq(users.isActive, true),
        ),
      );
  }

  /**
   * Who answers for a desk such as Finance or the GM's. While nobody else holds the role, that is the CEO, so an alert
   * always reaches someone.
   */
  async desk(companyId: string, role: 'GM' | 'FINANCE' | 'HR', except: string | null = null, db: DbOrTx = this.db): Promise<string[]> {
    const ids = [...new Set((await this.membersByRole(companyId, [role], db)).map((m) => m.userId))].filter((id) => id !== except);
    return ids.length ? ids : this.ceoIds(db);
  }

  /** Of these people, the ones who can still sign in and have a place in this company. */
  async working(companyId: string, userIds: string[], db: DbOrTx = this.db): Promise<Set<string>> {
    if (!userIds.length) return new Set();
    const rows = await db
      .selectDistinct({ id: users.id })
      .from(users)
      .innerJoin(memberships, eq(memberships.userId, users.id))
      .where(and(inArray(users.id, userIds), eq(users.isActive, true), eq(memberships.companyId, companyId), eq(memberships.isActive, true)));
    return new Set(rows.map((r) => r.id));
  }

  async ceoIds(db: DbOrTx = this.db): Promise<string[]> {
    const rows = await db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.groupRole, 'CEO'), eq(users.isActive, true)));
    return rows.map((r) => r.id);
  }

  async headOf(companyId: string, unitId: string | null, role: Role, db: DbOrTx = this.db) {
    if (!unitId) return null;
    const [m] = await this.membersOf(companyId, [unitId], [role], db);
    return m ?? null;
  }

  async childUnits(companyId: string, parentId: string, kind?: OrgUnitKind, db: DbOrTx = this.db) {
    const rows = await db
      .select()
      .from(orgUnits)
      .where(and(eq(orgUnits.companyId, companyId), eq(orgUnits.parentId, parentId)));
    return kind ? rows.filter((r) => r.kind === kind) : rows;
  }

  async unitsOfKind(companyId: string, kind: OrgUnitKind, db: DbOrTx = this.db) {
    return db
      .select()
      .from(orgUnits)
      .where(and(eq(orgUnits.companyId, companyId), eq(orgUnits.kind, kind)));
  }

  /**
   * Work out where a person sits for routing: a salesman's team, that team's leader,
   * the sales unit above it and its manager. Someone with two sales roles counts in the one asked for with `as`, if they hold it.
   */
  async position(companyId: string, userId: string, db: DbOrTx = this.db, as?: Role): Promise<ChainPosition | null> {
    const ms = await db
      .select({ role: memberships.role, orgUnitId: memberships.orgUnitId })
      .from(memberships)
      .where(
        and(eq(memberships.companyId, companyId), eq(memberships.userId, userId), eq(memberships.isActive, true)),
      )
      // Someone with the same role in two teams counts in the first, every time.
      .orderBy(asc(memberships.createdAt), asc(memberships.id));
    // Prefer the sales chain role if someone holds several.
    const order: Role[] = ['SALESMAN', 'TEAM_LEADER', 'SALES_MANAGER', 'DIRECTOR', 'GM', 'OPERATIONS', 'FINANCE', 'HR', 'ADMIN'];
    const m = ms.find((x) => x.role === as) ?? ms.sort((a, b) => order.indexOf(a.role) - order.indexOf(b.role))[0];
    if (!m) return null;
    // A turned-off login holds no place in the chain: nobody can hand them a lead or count on them.
    const [u] = await db.select({ isActive: users.isActive }).from(users).where(eq(users.id, userId));
    if (!u?.isActive) return null;
    const pos: ChainPosition = {
      role: m.role,
      orgUnitId: m.orgUnitId,
      teamId: null,
      salesUnitId: null,
      teamLeaderId: null,
      salesManagerId: null,
    };
    if (m.role === 'SALESMAN' || m.role === 'TEAM_LEADER') {
      const team = await this.unit(companyId, m.orgUnitId, db);
      pos.teamId = team?.id ?? null;
      pos.salesUnitId = team?.parentId ?? null;
      pos.teamLeaderId =
        m.role === 'TEAM_LEADER' ? userId : ((await this.headOf(companyId, pos.teamId, 'TEAM_LEADER', db))?.userId ?? null);
      pos.salesManagerId = (await this.headOf(companyId, pos.salesUnitId, 'SALES_MANAGER', db))?.userId ?? null;
    } else if (m.role === 'SALES_MANAGER') {
      pos.salesUnitId = m.orgUnitId;
      pos.salesManagerId = userId;
    }
    return pos;
  }

  // ---------- administration ----------

  /** Companies the actor can see, with their sector, in group order (sector, then name). */
  async listCompanies(actor: Actor) {
    const q = () =>
      this.db
        .select({
          id: companies.id,
          name: companies.name,
          slug: companies.slug,
          modules: companies.modules,
          sectorId: companies.sectorId,
          sectorName: sectors.name,
        })
        .from(companies)
        .leftJoin(sectors, eq(sectors.id, companies.sectorId));
    const order = [asc(sectors.createdAt), asc(companies.createdAt)] as const;
    if (actor.groupRole === 'CEO') return q().orderBy(...order);
    const ids = (
      await this.db.select({ c: memberships.companyId }).from(memberships).where(eq(memberships.userId, actor.userId))
    ).map((r) => r.c);
    return ids.length ? q().where(inArray(companies.id, ids)).orderBy(...order) : [];
  }

  async createSector(actor: Actor, name: string) {
    return this.db.transaction(async (tx) => {
      const [s] = await tx.insert(sectors).values({ name }).returning();
      await logAudit(tx, { companyId: null, actorId: actor.userId, type: 'SECTOR_ADDED', data: { unit: name } });
      return s;
    });
  }

  /** Creates a company and its root org unit. */
  async createCompany(actor: Actor, input: { name: string; slug: string; sectorId?: string | null; modules?: string[] }) {
    return this.db.transaction(async (tx) => {
      const [c] = await tx
        .insert(companies)
        .values({
          name: input.name,
          slug: input.slug,
          sectorId: input.sectorId ?? null,
          modules: input.modules ?? ['brokerage'],
        })
        .returning();
      await tx.insert(orgUnits).values({ companyId: c.id, parentId: null, kind: 'COMPANY', name: input.name });
      await logAudit(tx, { companyId: null, actorId: actor.userId, type: 'COMPANY_ADDED', data: { unit: input.name } });
      return c;
    });
  }

  async tree(companyId: string) {
    // Bounded by the org's shape, so not paged; the cap guards against a runaway import.
    const units = warnIfCapped(
      await this.db.select().from(orgUnits).where(eq(orgUnits.companyId, companyId)).orderBy(asc(orgUnits.name), asc(orgUnits.id)).limit(STRUCTURE_MAX),
      'org tree units',
    );
    const people = await this.db
      .select({
        membershipId: memberships.id,
        userId: users.id,
        name: users.name,
        email: users.email,
        role: memberships.role,
        orgUnitId: memberships.orgUnitId,
        isActive: memberships.isActive,
      })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(eq(memberships.companyId, companyId))
      .orderBy(asc(users.name), asc(memberships.id))
      .limit(STRUCTURE_MAX);
    warnIfCapped(people, 'org tree placements');
    return { units, people };
  }

  async createUnit(actor: CompanyActor, input: { parentId: string; kind: OrgUnitKind; name: string }) {
    const { companyId } = actor;
    const parent = await this.unit(companyId, input.parentId);
    if (!parent) throw new NotFoundException('Parent unit not found');
    const allowed: Record<OrgUnitKind, OrgUnitKind[]> = {
      COMPANY: ['DEPARTMENT', 'SALES_UNIT', 'TEAM'],
      DEPARTMENT: ['DEPARTMENT', 'SALES_UNIT', 'TEAM'],
      SALES_UNIT: ['TEAM'],
      TEAM: [],
    };
    if (!allowed[parent.kind].includes(input.kind)) {
      throw new BadRequestException(`A ${input.kind} can't sit under a ${parent.kind}`);
    }
    return this.db.transaction(async (tx) => {
      const [u] = await tx.insert(orgUnits).values({ companyId, ...input }).returning();
      const data = { unit: u.name, kind: u.kind, under: parent.name };
      await logAudit(tx, { companyId, actorId: actor.userId, type: 'UNIT_ADDED', data });
      return u;
    });
  }

  async rootUnit(companyId: string) {
    const [u] = await this.db
      .select()
      .from(orgUnits)
      .where(and(eq(orgUnits.companyId, companyId), isNull(orgUnits.parentId)));
    return u;
  }

  private async createUser(tx: Tx, input: { name: string; email: string; phone?: string | null; password: string }) {
    const email = input.email.trim().toLowerCase();
    const [exists] = await tx.select({ id: users.id }).from(users).where(eq(users.email, email));
    if (exists) throw new ConflictException('A user with this email already exists');
    const [u] = await tx
      .insert(users)
      .values({
        name: input.name,
        email,
        phone: input.phone ?? null,
        passwordHash: await hashPassword(input.password),
      })
      .returning({ id: users.id, name: users.name, email: users.email });
    return u;
  }

  /**
   * Creates a login and places it in one transaction: if the placement is refused, there is no login either.
   * Where the company keeps employee files, the login is for one of them and takes its name and phone.
   */
  async createPlacedUser(
    actor: Actor,
    input: { employeeId?: string; name?: string; email: string; phone?: string | null; password: string; companyId: string; orgUnitId: string; role: Role },
  ) {
    const { companyId, orgUnitId, role } = input;
    return this.db.transaction(async (tx) => {
      const file = (await keepsFiles(tx, companyId)) ? await fileForLogin(tx, companyId, input.employeeId) : null;
      const name = file?.name ?? input.name;
      if (!name) throw new BadRequestException('Name is required');
      const u = await this.createUser(tx, { name, phone: file ? file.phone : input.phone, email: input.email, password: input.password });
      if (file) await linkLogin(tx, file.id, u.id);
      const { unit } = await this.place(tx, actor, { userId: u.id, companyId, orgUnitId, role });
      await logAudit(tx, { companyId, actorId: actor.userId, subjectId: u.id, type: 'LOGIN_CREATED', data: { role, unit } });
      return u;
    });
  }

  /** Give a user a role in a company's org unit. */
  async addMembership(actor: Actor, input: { userId: string; companyId: string; orgUnitId: string; role: Role }) {
    return this.db.transaction(async (tx) => {
      const { membership, unit, isNew } = await this.place(tx, actor, input);
      if (isNew) {
        const data = { role: input.role, unit };
        await logAudit(tx, { companyId: input.companyId, actorId: actor.userId, subjectId: input.userId, type: 'ROLE_GIVEN', data });
      }
      return membership;
    });
  }

  /** Checks and makes a placement. Only the CEO can place someone in a second company. The caller records it. */
  private async place(tx: Tx, actor: Actor, input: { userId: string; companyId: string; orgUnitId: string; role: Role }) {
    const unit = await this.unit(input.companyId, input.orgUnitId, tx);
    if (!unit) throw new NotFoundException('Org unit not found in that company');
    const roleUnit: Partial<Record<Role, OrgUnitKind[]>> = {
      SALESMAN: ['TEAM'],
      TEAM_LEADER: ['TEAM'],
      SALES_MANAGER: ['SALES_UNIT'],
    };
    const kinds = roleUnit[input.role];
    if (kinds && !kinds.includes(unit.kind)) {
      throw new BadRequestException(`${input.role} must be placed in a ${kinds.join(' or ')}`);
    }
    if (actor.groupRole !== 'CEO') {
      if (input.companyId !== actor.companyId || !hasRole(actor, 'GM', 'ADMIN')) {
        throw new ForbiddenException('Only the GM or an admin can place people in this company');
      }
      const other = await tx
        .select({ c: memberships.companyId })
        .from(memberships)
        .where(and(eq(memberships.userId, input.userId), eq(memberships.isActive, true)));
      if (other.some((o) => o.c !== input.companyId)) {
        throw new ForbiddenException('Only the CEO can make someone work in two companies');
      }
      // P0-1: you can only place people below you, in roles below yours, and never yourself.
      if (input.userId === actor.userId) throw new ForbiddenException('You can’t change your own roles');
      const mine = actorRank(actor);
      if (ROLE_RANK[input.role] >= mine) throw new ForbiddenException('You can only give roles below your own');
      if ((await this.rankIn(input.companyId, input.userId, tx)) >= mine) {
        throw new ForbiddenException('You can only manage people below you');
      }
    }
    await assertEmployed(tx, actor, input.companyId, input.userId);
    if (input.role === 'TEAM_LEADER' || input.role === 'SALES_MANAGER') {
      const head = await this.headOf(input.companyId, input.orgUnitId, input.role, tx);
      if (head && head.userId !== input.userId) {
        throw new ConflictException(`${unit.name} already has a ${input.role === 'TEAM_LEADER' ? 'team leader' : 'sales manager'}`);
      }
    }
    const [held] = await tx
      .select({ id: memberships.id })
      .from(memberships)
      .where(
        and(
          eq(memberships.userId, input.userId),
          eq(memberships.companyId, input.companyId),
          eq(memberships.orgUnitId, input.orgUnitId),
          eq(memberships.role, input.role),
          eq(memberships.isActive, true),
        ),
      );
    const [membership] = await tx
      .insert(memberships)
      .values(input)
      .onConflictDoUpdate({
        target: [memberships.userId, memberships.companyId, memberships.orgUnitId, memberships.role],
        set: { isActive: true },
      })
      .returning();
    await this.followChart(tx, input.companyId, [input.orgUnitId]);
    return { membership, unit: unit.name, isNew: !held };
  }

  /** Ends a place. Open leads the person holds through it go to whoever `handover` says, in the same step. */
  async deactivateMembership(actor: Actor, companyId: string, membershipId: string, handover?: HandoverChoice) {
    const m = await this.endablePlace(actor, companyId, membershipId);
    if (!m.isActive) return;
    const after = await this.db.transaction(async (tx) => {
      await this.assertTakers(tx, placeOf(m), handover);
      await tx.update(memberships).set({ isActive: false }).where(eq(memberships.id, m.id));
      const data = { role: m.role, unit: (await this.unit(companyId, m.orgUnitId, tx))?.name };
      await logAudit(tx, { companyId, actorId: actor.userId, subjectId: m.userId, type: 'ROLE_REMOVED', data });
      const passed = await this.passOn(tx, placeOf(m), handover, actor.userId);
      await this.followChart(tx, companyId, [m.orgUnitId]);
      return passed;
    });
    await after();
    const [place] = await this.db
      .select({ id: memberships.id })
      .from(memberships)
      .where(and(eq(memberships.userId, m.userId), eq(memberships.companyId, companyId), eq(memberships.isActive, true)))
      .limit(1);
    if (!place) await this.staffChanged(actor, { userId: m.userId, companyId });
  }

  /** What this person would leave behind: everywhere if their login goes, or through one place. */
  async handoverPlan(actor: Actor & { companyId: string }, userId: string, membershipId?: string): Promise<HandoverPlan> {
    if (membershipId) {
      const m = await this.endablePlace(actor, actor.companyId, membershipId);
      if (m.userId !== userId) throw new NotFoundException('Placement not found');
      return this.planFor(this.db, placeOf(m));
    }
    await this.assertCanManage(actor, userId);
    return this.planFor(this.db, { userId });
  }

  private async planFor(db: DbOrTx, who: Leaving): Promise<HandoverPlan> {
    // Only the sales roles hold leads through a place.
    if (!this.leaving || (who.place && !SALES_ROLES.includes(who.place.role))) return { openLeads: 0, manager: null, teammates: 0 };
    return this.leaving.plan(db, who);
  }

  /** With open leads and someone to take them, the caller must say who. With nobody to take them, leaving is never blocked: they go back to Operations. */
  private async assertTakers(db: DbOrTx, who: Leaving, handover?: HandoverChoice) {
    if (handover) return;
    const plan = await this.planFor(db, who);
    if (plan.openLeads && (plan.manager || plan.teammates)) throw askWhoTakesThem(plan);
  }

  private async passOn(tx: Tx, who: Leaving, handover: HandoverChoice | undefined, byUserId: string): Promise<AfterCommit> {
    if (!this.leaving || (who.place && !SALES_ROLES.includes(who.place.role))) return nothingAfter;
    return this.leaving.handOver(tx, who, handover ?? 'MANAGER', byUserId);
  }

  /** A lead names the team leader and sales manager above it. When a seat changes hands, its leads name whoever has it now, or nobody. */
  private async followChart(tx: Tx, companyId: string, unitIds: string[]) {
    if (!unitIds.length) return;
    const units = sql.join(unitIds.map((id) => sql`${id}::uuid`), sql`, `);
    const seat = (role: Role, unit: string) => sql`(select m.user_id from memberships m join users u on u.id = m.user_id and u.is_active
      where m.company_id = ${companyId} and m.org_unit_id = ${sql.raw(unit)} and m.role = ${role} and m.is_active limit 1)`;
    await tx.execute(sql`
      with now as (
        select o.id, case when o.kind = 'TEAM' then ${seat('TEAM_LEADER', 'o.id')} end as leader, case when o.kind = 'SALES_UNIT' then ${seat('SALES_MANAGER', 'o.id')} end as manager, o.kind
          from org_units o where o.company_id = ${companyId} and o.id in (${units}) and o.kind in ('TEAM', 'SALES_UNIT'))
      update leads l set team_leader_id = case when now.kind = 'TEAM' then now.leader else l.team_leader_id end,
                         sales_manager_id = case when now.kind = 'SALES_UNIT' then now.manager else l.sales_manager_id end
        from now where l.company_id = ${companyId}
         and ((now.kind = 'TEAM' and l.team_id = now.id and l.team_leader_id is distinct from now.leader)
           or (now.kind = 'SALES_UNIT' and l.sales_unit_id = now.id and l.sales_manager_id is distinct from now.manager))`);
  }

  /** A salesman who changes team takes their clients along, so the new team leader and sales manager see them and are told about them. */
  private async bringClients(tx: Tx, companyId: string, userId: string, fromTeam: string, toTeam: string) {
    const team = await this.unit(companyId, toTeam, tx);
    await tx
      .update(leads)
      .set({
        teamId: toTeam,
        salesUnitId: team?.parentId ?? null,
        teamLeaderId: (await this.headOf(companyId, toTeam, 'TEAM_LEADER', tx))?.userId ?? null,
        salesManagerId: (await this.headOf(companyId, team?.parentId ?? null, 'SALES_MANAGER', tx))?.userId ?? null,
      })
      .where(and(eq(leads.companyId, companyId), eq(leads.holderUserId, userId), eq(leads.stage, 'SALESMAN'), eq(leads.teamId, fromTeam)));
  }

  /** The placement, if this person may end it. */
  private async endablePlace(actor: Actor, companyId: string, membershipId: string) {
    const [m] = await this.db
      .select()
      .from(memberships)
      .where(and(eq(memberships.id, membershipId), eq(memberships.companyId, companyId)));
    if (!m) throw new NotFoundException('Placement not found');
    if (actor.groupRole !== 'CEO') {
      if (m.userId === actor.userId) throw new ForbiddenException('You can’t change your own roles');
      const mine = actorRank(actor);
      if (ROLE_RANK[m.role] >= mine || (await this.rankIn(companyId, m.userId)) >= mine) {
        throw new ForbiddenException('You can only manage people below you');
      }
    }
    return m;
  }

  // ---------- people admin ----------

  /** Everyone placed in a company, with login status, their roles there and how many open leads they hold. */
  /**
   * People placed in a company, by name, a page at a time (q matches name or email; userId fetches one).
   * The page is over people, then their placements are loaded for just those people.
   */
  async people(
    companyId: string,
    f: { q?: string; userId?: string; active?: boolean; limit?: number; cursor?: string } = {},
  ): Promise<Page<PersonRow>> {
    const ks = keyset(PEOPLE_KEYS, f, { c: companyId, q: f.q?.trim(), u: f.userId, active: f.active });
    const like = f.q?.trim() ? `%${f.q.trim().replace(/[%_]/g, '')}%` : null;
    const pageRows = await this.db
      .select({ ...ks.select, id: users.id })
      .from(users)
      .where(
        and(
          sql`exists (select 1 from ${memberships} where ${memberships.userId} = ${users.id} and ${memberships.companyId} = ${companyId})`,
          f.userId ? eq(users.id, f.userId) : undefined,
          f.active ? eq(users.isActive, true) : undefined,
          like ? or(ilike(users.name, like), ilike(users.email, like)) : undefined,
          ks.where,
        ),
      )
      .orderBy(...ks.orderBy)
      .limit(ks.limit);
    const pg = ks.page(pageRows, (r) => r.id);
    if (!pg.items.length) return { items: [], nextCursor: null };
    const rows = await this.db
      .select({
        membershipId: memberships.id,
        membershipActive: memberships.isActive,
        role: memberships.role,
        orgUnitId: memberships.orgUnitId,
        userId: users.id,
        name: users.name,
        email: users.email,
        phone: users.phone,
        groupRole: users.groupRole,
        isActive: users.isActive,
        lockedUntil: users.lockedUntil,
        lastLoginAt: users.lastLoginAt,
      })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(and(eq(memberships.companyId, companyId), inArray(memberships.userId, pg.items)));
    const userIds = pg.items;
    const open = new Map<string, number>();
    const others = new Map<string, string[]>();
    if (userIds.length) {
      const counts = await this.db
        .select({ u: leads.holderUserId, n: sql<number>`count(*)::int` })
        .from(leads)
        .where(
          and(
            eq(leads.companyId, companyId),
            inArray(leads.holderUserId, userIds),
            sql`${leads.status} not in ('NOT_INTERESTED','DONE_DEAL')`,
          ),
        )
        .groupBy(leads.holderUserId);
      for (const c of counts) if (c.u) open.set(c.u, c.n);
      const elsewhere = await this.db
        .select({ u: memberships.userId, name: companies.name })
        .from(memberships)
        .innerJoin(companies, eq(companies.id, memberships.companyId))
        .where(and(inArray(memberships.userId, userIds), ne(memberships.companyId, companyId), eq(memberships.isActive, true)));
      for (const e of elsewhere) others.set(e.u, [...new Set([...(others.get(e.u) ?? []), e.name])]);
    }
    const byUser = new Map<string, PersonRow>();
    for (const r of rows) {
      let p = byUser.get(r.userId);
      if (!p) {
        p = {
          userId: r.userId,
          name: r.name,
          email: r.email,
          phone: r.phone,
          isCeo: r.groupRole === 'CEO',
          isActive: r.isActive,
          locked: !!r.lockedUntil && r.lockedUntil > new Date(),
          lastLoginAt: r.lastLoginAt?.toISOString() ?? null,
          openLeads: open.get(r.userId) ?? 0,
          otherCompanies: others.get(r.userId) ?? [],
          roles: [],
        };
        byUser.set(r.userId, p);
      }
      if (r.membershipActive) p.roles.push({ membershipId: r.membershipId, role: r.role, orgUnitId: r.orgUnitId });
    }
    return { items: userIds.map((id) => byUser.get(id)!).filter(Boolean), nextCursor: pg.nextCursor };
  }

  /**
   * Who may change someone's login (name, email, password, on/off):
   * - the CEO: anyone but another CEO;
   * - yourself: your own;
   * - a GM or admin: only people actively placed in their company, strictly below them (P0-1),
   *   and only if that login works in no other company, since a login is shared across companies (P0-2).
   */
  private async assertCanManage(actor: Actor, userId: string) {
    const [u] = await this.db.select().from(users).where(eq(users.id, userId));
    if (!u) throw new NotFoundException('User not found');
    if (u.groupRole === 'CEO' && actor.userId !== u.id) throw new ForbiddenException('The CEO login can only be changed by the CEO');
    if (actor.groupRole === 'CEO' || actor.userId === u.id) return u;
    const active = await this.db
      .select({ companyId: memberships.companyId, role: memberships.role })
      .from(memberships)
      .where(and(eq(memberships.userId, userId), eq(memberships.isActive, true)));
    const here = active.filter((m) => m.companyId === actor.companyId);
    if (!here.length) throw new NotFoundException('User not found');
    if (active.some((m) => m.companyId !== actor.companyId)) {
      throw new ForbiddenException('This person also works in another company, so only the CEO can change their login');
    }
    if (Math.max(...here.map((m) => ROLE_RANK[m.role])) >= actorRank(actor)) {
      throw new ForbiddenException('You can only manage people below you');
    }
    return u;
  }

  /** Someone's highest people-admin rank among their active roles in a company. */
  private async rankIn(companyId: string, userId: string, db: DbOrTx = this.db) {
    const rows = await db
      .select({ role: memberships.role })
      .from(memberships)
      .where(and(eq(memberships.companyId, companyId), eq(memberships.userId, userId), eq(memberships.isActive, true)));
    const [u] = await db.select({ g: users.groupRole }).from(users).where(eq(users.id, userId));
    if (u?.g === 'CEO') return CEO_RANK;
    return Math.max(0, ...rows.map((r) => ROLE_RANK[r.role]));
  }

  async updateUser(actor: Actor, userId: string, input: { name?: string; email?: string; phone?: string | null }) {
    if (actor.userId === userId && actor.groupRole !== 'CEO') throw new ForbiddenException('Someone above you changes the details of your own login');
    await this.assertCanManage(actor, userId);
    const patch: { name?: string; email?: string; phone?: string | null } = {};
    if (input.name !== undefined) patch.name = input.name.trim();
    if (input.phone !== undefined) patch.phone = input.phone?.trim() || null;
    if (input.email !== undefined) {
      const email = input.email.trim().toLowerCase();
      const [taken] = await this.db.select({ id: users.id }).from(users).where(and(eq(users.email, email), ne(users.id, userId)));
      if (taken) throw new ConflictException('A user with this email already exists');
      patch.email = email;
    }
    if (!Object.keys(patch).length) return { ok: true };
    await this.db.transaction(async (tx) => {
      const [was] = await tx.select({ name: users.name, email: users.email, phone: users.phone }).from(users).where(eq(users.id, userId)).for('update');
      const changes = auditChanges(was, patch as Partial<typeof was> & Record<string, string | null>);
      if (!changes.length) return;
      await tx.update(users).set(patch).where(eq(users.id, userId));
      await renameFiles(tx, actor.userId, userId, changes);
      await logLoginChange(tx, actor, userId, 'LOGIN_CHANGED', { changes });
    });
    return { ok: true };
  }

  /** Sets a new password, clears any lockout and signs the person out everywhere. */
  async setPassword(actor: Actor, userId: string, password: string) {
    // Your own password changes only with the current one, on the profile page (/auth/password).
    if (userId === actor.userId) throw new BadRequestException('Change your own password from your profile');
    await this.assertCanManage(actor, userId);
    await this.db.transaction(async (tx) => {
      await tx
        .update(users)
        .set({ passwordHash: await hashPassword(password), failedLogins: 0, lockedUntil: null })
        .where(eq(users.id, userId));
      await tx.delete(sessions).where(eq(sessions.userId, userId));
      await logLoginChange(tx, actor, userId, 'PASSWORD_RESET');
    });
    this.live.dropUser(userId);
    return { ok: true };
  }

  /**
   * Turning a login off signs the person out at once and, in the same step, passes their open leads to whoever
   * `handover` says. Without an answer it is refused with OPEN_LEADS, unless nobody could take them.
   */
  async setActive(actor: Actor, userId: string, active: boolean, handover?: HandoverChoice) {
    if (userId === actor.userId) throw new BadRequestException('You can’t turn off your own login');
    await this.assertCanManage(actor, userId);
    const { was, after } = await this.db.transaction(async (tx) => {
      const [was] = await tx.select({ isActive: users.isActive }).from(users).where(eq(users.id, userId)).for('update');
      if (active) await assertMayWork(tx, userId);
      else await this.assertTakers(tx, { userId }, handover);
      await tx
        .update(users)
        .set(active ? { isActive: true, failedLogins: 0, lockedUntil: null } : { isActive: false })
        .where(eq(users.id, userId));
      const seats = await tx.select({ companyId: memberships.companyId, unitId: memberships.orgUnitId }).from(memberships).where(and(eq(memberships.userId, userId), eq(memberships.isActive, true)));
      const follow = async () => {
        for (const c of new Set(seats.map((s) => s.companyId))) await this.followChart(tx, c, seats.filter((s) => s.companyId === c).map((s) => s.unitId));
      };
      if (was.isActive !== active) await logLoginChange(tx, actor, userId, active ? 'LOGIN_ON' : 'LOGIN_OFF');
      if (active) {
        await follow();
        return { was, after: nothingAfter };
      }
      await tx.delete(sessions).where(eq(sessions.userId, userId));
      const passed = await this.passOn(tx, { userId }, handover, actor.userId);
      await follow();
      return { was, after: passed };
    });
    if (!active) this.live.dropUser(userId);
    await after();
    if (was.isActive && !active) await this.staffChanged(actor, { userId });
    return { ok: true };
  }

  /**
   * Move someone to another unit or role in the same company. The new place is checked before the old one ends.
   * A salesman who changes team keeps their clients. Someone who changes role, or leads another team or unit, can't work
   * the old place's leads any more, so those are passed on.
   */
  async moveMembership(actor: Actor, companyId: string, membershipId: string, input: { orgUnitId: string; role: Role; handover?: HandoverChoice }) {
    const [m] = await this.db
      .select()
      .from(memberships)
      .where(and(eq(memberships.id, membershipId), eq(memberships.companyId, companyId)));
    if (!m) throw new NotFoundException('Placement not found');
    if (m.orgUnitId === input.orgUnitId && m.role === input.role) return m;
    await this.endablePlace(actor, companyId, membershipId);
    const newRole = m.role !== input.role;
    const passOn = newRole || m.role !== 'SALESMAN';
    if (passOn) await this.assertTakers(this.db, placeOf(m), input.handover);
    const { next, unit, after } = await this.db.transaction(async (tx) => {
      const { membership, unit } = await this.place(tx, actor, { userId: m.userId, companyId, orgUnitId: input.orgUnitId, role: input.role });
      await tx.update(memberships).set({ isActive: false }).where(eq(memberships.id, membershipId));
      const data = { role: input.role, unit, fromRole: m.role, fromUnit: (await this.unit(companyId, m.orgUnitId, tx))?.name };
      await logAudit(tx, { companyId, actorId: actor.userId, subjectId: m.userId, type: 'ROLE_MOVED', data });
      if (!passOn) await this.bringClients(tx, companyId, m.userId, m.orgUnitId, input.orgUnitId);
      const passed = passOn ? await this.passOn(tx, placeOf(m), input.handover, actor.userId) : nothingAfter;
      await this.followChart(tx, companyId, [m.orgUnitId, input.orgUnitId]);
      return { next: membership, unit, after: passed };
    });
    await after();
    if (newRole) await this.staffChanged(actor, { userId: m.userId, companyId, moved: { role: input.role, unit } });
    return next;
  }

  async renameUnit(actor: CompanyActor, id: string, name: string) {
    const { companyId } = actor;
    return this.db.transaction(async (tx) => {
      const mine = and(eq(orgUnits.id, id), eq(orgUnits.companyId, companyId));
      const [was] = await tx.select().from(orgUnits).where(mine).for('update');
      if (!was) throw new NotFoundException('Org unit not found');
      if (was.name === name) return was;
      const [u] = await tx.update(orgUnits).set({ name }).where(mine).returning();
      if (!u.parentId) await tx.update(companies).set({ name }).where(eq(companies.id, companyId));
      const data = { unit: name, fromUnit: was.name, kind: u.kind };
      await logAudit(tx, { companyId, actorId: actor.userId, type: 'UNIT_RENAMED', data });
      return u;
    });
  }

  /** Only an empty unit can go: no sub-units, no one placed there now or before, and no leads that point at it. */
  async deleteUnit(actor: CompanyActor, id: string) {
    const { companyId } = actor;
    const unit = await this.unit(companyId, id);
    if (!unit) throw new NotFoundException('Org unit not found');
    if (!unit.parentId) throw new BadRequestException('The company itself can’t be removed');
    const [child] = await this.db.select({ id: orgUnits.id }).from(orgUnits).where(eq(orgUnits.parentId, id)).limit(1);
    if (child) throw new ConflictException('Remove or move the units inside it first');
    const [member] = await this.db.select({ id: memberships.id }).from(memberships).where(eq(memberships.orgUnitId, id)).limit(1);
    if (member) throw new ConflictException('People have been placed here, so it stays for the history. Rename it instead');
    const [lead] = await this.db
      .select({ id: leads.id })
      .from(leads)
      .where(sql`${leads.salesUnitId} = ${id} or ${leads.teamId} = ${id}`)
      .limit(1);
    if (lead) throw new ConflictException('Leads have passed through here, so it stays for the history. Rename it instead');
    await this.db.transaction(async (tx) => {
      await tx.delete(orgUnits).where(eq(orgUnits.id, id));
      await logAudit(tx, { companyId, actorId: actor.userId, type: 'UNIT_REMOVED', data: { unit: unit.name, kind: unit.kind } });
    });
    return { ok: true };
  }
}

const placeOf = (m: typeof memberships.$inferSelect): Leaving => ({
  userId: m.userId,
  place: { companyId: m.companyId, orgUnitId: m.orgUnitId, role: m.role },
});

export interface PersonRow {
  userId: string;
  name: string;
  email: string;
  phone: string | null;
  isCeo: boolean;
  isActive: boolean;
  locked: boolean;
  lastLoginAt: string | null;
  openLeads: number;
  otherCompanies: string[];
  roles: Array<{ membershipId: string; role: Role; orgUnitId: string }>;
}

/** People-admin rank: you can only grant, edit, reset or turn off someone strictly below you. */
const ROLE_RANK: Record<Role, number> = {
  GM: 3,
  ADMIN: 2,
  DIRECTOR: 1,
  SALES_MANAGER: 1,
  TEAM_LEADER: 1,
  SALESMAN: 1,
  OPERATIONS: 1,
  // Whoever holds this role changes the company's books, which the GM can only read: only the CEO gives it or manages its login.
  FINANCE: 3,
  // Whoever holds this role sees everyone's salary and papers.
  HR: 3,
};
const CEO_RANK = 4;

function actorRank(a: Actor): number {
  if (a.groupRole === 'CEO') return CEO_RANK;
  return Math.max(0, ...a.memberships.map((m) => ROLE_RANK[m.role]));
}

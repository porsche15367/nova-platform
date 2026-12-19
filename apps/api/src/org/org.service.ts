import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import type { OrgUnitKind, Role } from '@nova/shared';
import { DB } from '../common/tokens';
import type { Db, DbOrTx } from '../database/db';
import { companies, memberships, orgUnits, sectors, users } from '../database/schema';
import { hashPassword } from '../auth/password';
import { hasRole, type Actor } from '../auth/actor';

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

@Injectable()
export class OrgService {
  constructor(@Inject(DB) private readonly db: Db) {}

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
   * the sales unit above it and its manager.
   */
  async position(companyId: string, userId: string, db: DbOrTx = this.db): Promise<ChainPosition | null> {
    const ms = await db
      .select({ role: memberships.role, orgUnitId: memberships.orgUnitId })
      .from(memberships)
      .where(
        and(eq(memberships.companyId, companyId), eq(memberships.userId, userId), eq(memberships.isActive, true)),
      );
    // Prefer the sales chain role if someone holds several.
    const order: Role[] = ['SALESMAN', 'TEAM_LEADER', 'SALES_MANAGER', 'DIRECTOR', 'GM', 'OPERATIONS', 'FINANCE', 'ADMIN'];
    const m = ms.sort((a, b) => order.indexOf(a.role) - order.indexOf(b.role))[0];
    if (!m) return null;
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

  async listCompanies(actor: Actor) {
    if (actor.groupRole === 'CEO') return this.db.select().from(companies);
    const ids = (
      await this.db.select({ c: memberships.companyId }).from(memberships).where(eq(memberships.userId, actor.userId))
    ).map((r) => r.c);
    return ids.length ? this.db.select().from(companies).where(inArray(companies.id, ids)) : [];
  }

  async createSector(name: string) {
    const [s] = await this.db.insert(sectors).values({ name }).returning();
    return s;
  }

  /** Creates a company and its root org unit. */
  async createCompany(input: { name: string; slug: string; sectorId?: string | null; modules?: string[] }) {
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
      return c;
    });
  }

  async tree(companyId: string) {
    const units = await this.db.select().from(orgUnits).where(eq(orgUnits.companyId, companyId));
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
      .where(eq(memberships.companyId, companyId));
    return { units, people };
  }

  async createUnit(companyId: string, input: { parentId: string; kind: OrgUnitKind; name: string }) {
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
    const [u] = await this.db.insert(orgUnits).values({ companyId, ...input }).returning();
    return u;
  }

  async rootUnit(companyId: string) {
    const [u] = await this.db
      .select()
      .from(orgUnits)
      .where(and(eq(orgUnits.companyId, companyId), isNull(orgUnits.parentId)));
    return u;
  }

  async createUser(input: { name: string; email: string; phone?: string | null; password: string; groupRole?: 'CEO' | null }) {
    const email = input.email.trim().toLowerCase();
    const [exists] = await this.db.select({ id: users.id }).from(users).where(eq(users.email, email));
    if (exists) throw new ConflictException('A user with this email already exists');
    const [u] = await this.db
      .insert(users)
      .values({
        name: input.name,
        email,
        phone: input.phone ?? null,
        passwordHash: await hashPassword(input.password),
        groupRole: input.groupRole ?? null,
      })
      .returning({ id: users.id, name: users.name, email: users.email });
    return u;
  }

  /**
   * Give a user a role in a company's org unit. Only the CEO can place someone in a second company.
   */
  async addMembership(actor: Actor, input: { userId: string; companyId: string; orgUnitId: string; role: Role }) {
    const unit = await this.unit(input.companyId, input.orgUnitId);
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
      const other = await this.db
        .select({ c: memberships.companyId })
        .from(memberships)
        .where(and(eq(memberships.userId, input.userId), eq(memberships.isActive, true)));
      if (other.some((o) => o.c !== input.companyId)) {
        throw new ForbiddenException('Only the CEO can make someone work in two companies');
      }
    }
    if (input.role === 'TEAM_LEADER' || input.role === 'SALES_MANAGER') {
      const head = await this.headOf(input.companyId, input.orgUnitId, input.role);
      if (head && head.userId !== input.userId) {
        throw new ConflictException(`${unit.name} already has a ${input.role === 'TEAM_LEADER' ? 'team leader' : 'sales manager'}`);
      }
    }
    const [m] = await this.db
      .insert(memberships)
      .values(input)
      .onConflictDoUpdate({
        target: [memberships.userId, memberships.companyId, memberships.orgUnitId, memberships.role],
        set: { isActive: true },
      })
      .returning();
    return m;
  }

  async deactivateMembership(companyId: string, membershipId: string) {
    await this.db
      .update(memberships)
      .set({ isActive: false })
      .where(and(eq(memberships.id, membershipId), eq(memberships.companyId, companyId)));
  }
}

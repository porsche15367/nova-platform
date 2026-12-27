import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { type OrgUnitKind, type Role } from '@nova/shared';
import { DB } from '../common/tokens';
import type { Db, DbOrTx } from '../database/db';
import { memberships, orgUnits, users } from '../database/schema';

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
}

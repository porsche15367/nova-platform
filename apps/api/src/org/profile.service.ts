import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, eq } from 'drizzle-orm';
import { auditChanges, type PersonRef, type ProfileItem, type ProfilePlacement, type Role } from '@nova/shared';
import { logLoginChange } from '../audit/audit';
import { DB } from '../common/tokens';
import type { Db } from '../database/db';
import { companies, memberships, orgUnits, users } from '../database/schema';
import { hasRole, type Actor } from '../auth/actor';

/** Roles that run a unit, highest first: GM for the company, director for a department, sales manager, team leader. */
const HEAD_ORDER: Role[] = ['GM', 'DIRECTOR', 'SALES_MANAGER', 'TEAM_LEADER'];

interface Member {
  userId: string;
  name: string;
  role: Role;
  orgUnitId: string;
}

/** One company's org units and the active people in them, to work out who reports to whom. */
class CompanyOrg {
  private readonly units: Map<string, { id: string; parentId: string | null; name: string }>;
  constructor(
    units: Array<{ id: string; parentId: string | null; name: string }>,
    private readonly people: Member[],
  ) {
    this.units = new Map(units.map((u) => [u.id, u]));
  }

  path(unitId: string): string[] {
    const out: string[] = [];
    for (let u = this.units.get(unitId); u; u = u.parentId ? this.units.get(u.parentId) : undefined) out.unshift(u.name);
    return out;
  }

  /** The person who runs a unit, if anyone does. */
  head(unitId: string): Member | null {
    const heads = this.people
      .filter((p) => p.orgUnitId === unitId && HEAD_ORDER.includes(p.role))
      .sort((a, b) => HEAD_ORDER.indexOf(a.role) - HEAD_ORDER.indexOf(b.role) || a.name.localeCompare(b.name));
    return heads[0] ?? null;
  }

  /** Walks up from the person's unit to the first head that isn't them. null at the top of the company. */
  reportsTo(userId: string, unitId: string): Member | null {
    for (let u = this.units.get(unitId); u; u = u.parentId ? this.units.get(u.parentId) : undefined) {
      const h = this.head(u.id);
      if (h && h.userId !== userId) return h;
    }
    return null;
  }

  directReports(userId: string): Member[] {
    const seen = new Map<string, Member>();
    for (const p of this.people) {
      if (p.userId === userId || seen.has(p.userId)) continue;
      if (this.reportsTo(p.userId, p.orgUnitId)?.userId === userId) seen.set(p.userId, p);
    }
    return [...seen.values()].sort((a, b) => HEAD_ORDER.indexOf(b.role) - HEAD_ORDER.indexOf(a.role) || a.name.localeCompare(b.name));
  }
}

@Injectable()
export class ProfileService {
  constructor(@Inject(DB) private readonly db: Db) {}

  private async companyOrg(companyId: string): Promise<CompanyOrg> {
    const units = await this.db
      .select({ id: orgUnits.id, parentId: orgUnits.parentId, name: orgUnits.name })
      .from(orgUnits)
      .where(eq(orgUnits.companyId, companyId));
    const people = await this.db
      .select({ userId: users.id, name: users.name, role: memberships.role, orgUnitId: memberships.orgUnitId })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(and(eq(memberships.companyId, companyId), eq(memberships.isActive, true), eq(users.isActive, true)));
    return new CompanyOrg(units, people);
  }

  /** The group CEO a GM reports to. With more than one CEO login, the first one made. */
  private async groupCeo(except: string): Promise<PersonRef | null> {
    const ceos = await this.db
      .select({ id: users.id, name: users.name })
      .from(users)
      .where(and(eq(users.groupRole, 'CEO'), eq(users.isActive, true)))
      .orderBy(asc(users.createdAt));
    return ceos.find((c) => c.id !== except) ?? null;
  }

  /**
   * A profile is visible to the person, to the CEO, and to anyone working in a company the person works in.
   * Everyone else gets "not found", so the profile's existence isn't revealed.
   */
  async profile(actor: Actor, userId: string): Promise<ProfileItem> {
    const [u] = await this.db.select().from(users).where(eq(users.id, userId));
    if (!u) throw new NotFoundException('Person not found');
    const self = u.id === actor.userId;
    const viewerIsCeo = actor.groupRole === 'CEO';
    const ms = await this.db
      .select({
        companyId: memberships.companyId,
        companyName: companies.name,
        role: memberships.role,
        orgUnitId: memberships.orgUnitId,
        createdAt: memberships.createdAt,
      })
      .from(memberships)
      .innerJoin(companies, eq(companies.id, memberships.companyId))
      .where(and(eq(memberships.userId, u.id), eq(memberships.isActive, true)))
      .orderBy(asc(companies.name));
    const sharesCompany = !!actor.companyId && ms.some((m) => m.companyId === actor.companyId);
    if (!self && !viewerIsCeo && !sharesCompany) throw new NotFoundException('Person not found');

    // Only the person and the CEO see every company the person works in; colleagues see the one they share.
    const shown = self || viewerIsCeo ? ms : ms.filter((m) => m.companyId === actor.companyId);
    const orgs = new Map<string, CompanyOrg>();
    const org = async (companyId: string) => {
      if (!orgs.has(companyId)) orgs.set(companyId, await this.companyOrg(companyId));
      return orgs.get(companyId)!;
    };

    const placements: ProfilePlacement[] = [];
    for (const m of shown) {
      const o = await org(m.companyId);
      const boss = o.reportsTo(u.id, m.orgUnitId);
      const ceo = boss ? null : await this.groupCeo(u.id);
      const path = o.path(m.orgUnitId);
      placements.push({
        companyId: m.companyId,
        companyName: m.companyName,
        role: m.role,
        unitName: path.at(-1) ?? m.companyName,
        unitPath: path,
        reportsTo: boss ? { id: boss.userId, name: boss.name, role: boss.role } : ceo ? { ...ceo, role: 'CEO' } : null,
        since: m.createdAt.toISOString(),
      });
    }

    const here = actor.companyId && ms.some((m) => m.companyId === actor.companyId) ? actor.companyId : null;
    const directReports = here
      ? (await org(here)).directReports(u.id).map((p) => ({ id: p.userId, name: p.name, role: p.role }))
      : [];

    // Sign-in details: the person, the CEO, and a company's GM or admin (but nobody below the CEO sees a CEO's).
    const managesLogins = viewerIsCeo || (sharesCompany && u.groupRole !== 'CEO' && hasRole(actor, 'GM', 'ADMIN'));
    return {
      userId: u.id,
      name: u.name,
      email: u.email,
      phone: u.phone,
      isCeo: u.groupRole === 'CEO',
      isSelf: self,
      memberSince: u.createdAt.toISOString(),
      account: self || managesLogins ? { isActive: u.isActive, lastLoginAt: u.lastLoginAt?.toISOString() ?? null, locale: u.locale } : null,
      placements,
      directReports,
    };
  }

  /** People keep their own phone number up to date. Name and email are changed by whoever manages logins. */
  async updateOwn(actor: Actor, input: { phone?: string | null }) {
    if (input.phone !== undefined) {
      const phone = input.phone?.trim() || null;
      if (phone && !/^\+?[\d\s\-()]+$/.test(phone)) throw new BadRequestException('Use only digits, spaces, dashes, brackets and a leading +');
      if (phone && phone.replace(/\D/g, '').length < 8) throw new BadRequestException('Phone number looks too short');
      await this.db.transaction(async (tx) => {
        const [was] = await tx.select({ phone: users.phone }).from(users).where(eq(users.id, actor.userId)).for('update');
        const changes = auditChanges(was, { phone });
        if (!changes.length) return;
        await tx.update(users).set({ phone }).where(eq(users.id, actor.userId));
        await logLoginChange(tx, actor, actor.userId, 'LOGIN_CHANGED', { changes });
      });
    }
    return { ok: true };
  }
}

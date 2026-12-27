import { Injectable } from '@nestjs/common';
import { and, eq, inArray, or, sql, type SQL } from 'drizzle-orm';
import { canSeeLeadHistory } from '@nova/shared';
import { deals, leads } from '../database/schema';
import { hasRole, isCompanyWide, unitsWithRole, type Actor } from '../auth/actor';
import type { CompanyActor } from '../auth/decorators';

type LeadRow = typeof leads.$inferSelect;
type DealRow = typeof deals.$inferSelect;

/**
 * Access follows the org chart, and the server applies it to every query:
 * - CEO, GM, director, operations and admin see the whole company;
 * - a sales manager sees their unit; a team leader sees their team;
 * - a salesman sees only the leads they hold right now.
 */
@Injectable()
export class AccessService {
  leadScope(a: CompanyActor): SQL {
    const inCompany = eq(leads.companyId, a.companyId);
    if (isCompanyWide(a)) return inCompany;
    const parts: SQL[] = [];
    const units = unitsWithRole(a, 'SALES_MANAGER');
    if (units.length) parts.push(inArray(leads.salesUnitId, units));
    const teams = unitsWithRole(a, 'TEAM_LEADER');
    if (teams.length) parts.push(inArray(leads.teamId, teams));
    if (hasRole(a, 'SALESMAN')) parts.push(and(eq(leads.stage, 'SALESMAN'), eq(leads.holderUserId, a.userId))!);
    if (!parts.length) return sql`false`;
    return and(inCompany, or(...parts))!;
  }

  /** t is another alias of the deals table, for a condition on a second deal in the same query. */
  dealScope(a: CompanyActor, t: typeof deals = deals): SQL {
    const inCompany = eq(t.companyId, a.companyId);
    if (isCompanyWide(a) || hasRole(a, 'FINANCE')) return inCompany;
    const parts: SQL[] = [];
    const units = unitsWithRole(a, 'SALES_MANAGER');
    if (units.length) parts.push(inArray(t.salesUnitId, units));
    const teams = unitsWithRole(a, 'TEAM_LEADER');
    if (teams.length) parts.push(inArray(t.teamId, teams));
    if (hasRole(a, 'SALESMAN')) parts.push(eq(t.salesmanId, a.userId));
    if (!parts.length) return sql`false`;
    return and(inCompany, or(...parts))!;
  }

  canSeeLead(a: CompanyActor, l: LeadRow): boolean {
    if (l.companyId !== a.companyId) return false;
    if (isCompanyWide(a)) return true;
    if (l.salesUnitId && unitsWithRole(a, 'SALES_MANAGER').includes(l.salesUnitId)) return true;
    if (l.teamId && unitsWithRole(a, 'TEAM_LEADER').includes(l.teamId)) return true;
    return hasRole(a, 'SALESMAN') && l.stage === 'SALESMAN' && l.holderUserId === a.userId;
  }

  /** Lead history is for everyone except salesmen (and finance, who only handle deals). */
  canSeeHistory(a: Actor): boolean {
    if (a.groupRole === 'CEO') return true;
    return a.memberships.some((m) => canSeeLeadHistory(m.role));
  }

  /** Which campaign brought a lead in: for everyone who may read its history, so never for salesmen. */
  canSeeCampaign(a: Actor): boolean {
    return this.canSeeHistory(a);
  }

  /** Who sent the client: hidden from salesmen like the campaign, as the referrer may be a client who isn't theirs. */
  canSeeReferrer(a: Actor): boolean {
    return this.canSeeHistory(a);
  }

  /** The salesman asks one of these for more time, so a unit isn't held back forever by the person who reserved it. */
  canExtendReservation(a: CompanyActor, d: DealRow): boolean {
    if (d.companyId !== a.companyId || d.kind !== 'RESERVATION' || d.financeStatus === 'CANCELLED' || d.financeStatus === 'COLLECTED') return false;
    // Nobody gives their own client more time, except the CEO.
    if (d.salesmanId === a.userId && !hasRole(a, 'CEO')) return false;
    if (hasRole(a, 'CEO', 'GM', 'DIRECTOR', 'FINANCE')) return true;
    if (d.salesUnitId && unitsWithRole(a, 'SALES_MANAGER').includes(d.salesUnitId)) return true;
    return !!d.teamId && unitsWithRole(a, 'TEAM_LEADER').includes(d.teamId);
  }

  canSeeDeal(a: CompanyActor, d: DealRow): boolean {
    if (d.companyId !== a.companyId) return false;
    if (isCompanyWide(a) || hasRole(a, 'FINANCE')) return true;
    if (d.salesUnitId && unitsWithRole(a, 'SALES_MANAGER').includes(d.salesUnitId)) return true;
    if (d.teamId && unitsWithRole(a, 'TEAM_LEADER').includes(d.teamId)) return true;
    return d.salesmanId === a.userId;
  }
}

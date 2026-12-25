import { alias } from 'drizzle-orm/pg-core';
import { and, eq, type SQL } from 'drizzle-orm';
import type { LeadSummary, Page } from '@nova/shared';
import type { keyset } from '../common/page';
import type { DbOrTx } from '../database/db';
import { campaigns, clients, leads, orgUnits, users } from '../database/schema';

const holder = alias(users, 'holder');
const sm = alias(users, 'sm');
const tl = alias(users, 'tl');
const salesman = alias(users, 'salesman');
const team = alias(orgUnits, 'team');

const ref = (id: string | null, name: string | null) => (id && name ? { id, name } : null);

function base(db: DbOrTx, where: SQL | undefined, extra: Record<string, SQL> = {}) {
  return db
    .select({
      lead: leads,
      client: { id: clients.id, name: clients.name, phone: clients.phoneDisplay },
      holderName: holder.name,
      smName: sm.name,
      tlName: tl.name,
      salesmanName: salesman.name,
      teamName: team.name,
      campaignName: campaigns.name,
      ...extra,
    })
    .from(leads)
    .innerJoin(clients, eq(clients.id, leads.clientId))
    .leftJoin(holder, eq(holder.id, leads.holderUserId))
    .leftJoin(sm, eq(sm.id, leads.salesManagerId))
    .leftJoin(tl, eq(tl.id, leads.teamLeaderId))
    .leftJoin(salesman, eq(salesman.id, leads.salesmanId))
    .leftJoin(team, eq(team.id, leads.teamId))
    .leftJoin(campaigns, eq(campaigns.id, leads.campaignId))
    .where(where)
    .$dynamic();
}

/**
 * Leads as each reader may see them: the campaign goes to everyone but salesmen (and finance).
 * It is left out unless the caller asks, so a new screen can't leak it by accident.
 */
export interface LeadView {
  campaign?: boolean;
}

/** Leads with their client and the people around them, shaped for the API. For small, bounded sets. */
export async function selectLeadSummaries(
  db: DbOrTx,
  where: SQL | undefined,
  opts: { orderBy?: SQL | SQL[]; limit?: number } & LeadView = {},
): Promise<LeadSummary[]> {
  let q = base(db, where);
  if (opts.orderBy) q = q.orderBy(...(Array.isArray(opts.orderBy) ? opts.orderBy : [opts.orderBy]));
  q = q.limit(Math.min(opts.limit ?? 100, 500));
  return (await q).map((r) => toSummary(r, opts));
}

/** One keyset page of leads. `where` is the access scope and filters; the cursor predicate is ANDed after it. */
export async function selectLeadPage(db: DbOrTx, where: SQL | undefined, ks: ReturnType<typeof keyset>, view: LeadView = {}): Promise<Page<LeadSummary>> {
  const rows = await base(db, and(where, ks.where), ks.select).orderBy(...ks.orderBy).limit(ks.limit);
  return ks.page(rows, (r) => toSummary(r, view));
}

type Row = Awaited<ReturnType<ReturnType<typeof base>['execute']>>[number];

function toSummary(r: Row, view: LeadView): LeadSummary {
    const l = r.lead;
    return {
      id: l.id,
      kind: l.kind,
      status: l.status,
      stage: l.stage,
      client: r.client,
      propertyType: l.propertyType,
      rooms: l.rooms,
      bathrooms: l.bathrooms,
      budgetMin: l.budgetMin,
      budgetMax: l.budgetMax,
      source: l.source,
      project: l.project,
      developer: l.developer,
      note: l.note,
      holder: ref(l.holderUserId, r.holderName),
      salesManager: ref(l.salesManagerId, r.smName),
      teamLeader: ref(l.teamLeaderId, r.tlName),
      salesman: ref(l.salesmanId, r.salesmanName),
      team: ref(l.teamId, r.teamName),
      assignedAt: l.assignedAt?.toISOString() ?? null,
      clockDeadline: l.clockDeadline?.toISOString() ?? null,
      clockExpiredAt: l.clockExpiredAt?.toISOString() ?? null,
      callbackAt: l.callbackAt?.toISOString() ?? null,
      meetingAt: l.meetingAt?.toISOString() ?? null,
      meetingPlace: l.meetingPlace,
      lostReason: l.lostReason,
      notReachableCount: l.notReachableCount,
      ...(view.campaign ? { campaign: ref(l.campaignId, r.campaignName) } : {}),
      lastActionAt: l.lastActionAt?.toISOString() ?? null,
      createdAt: l.createdAt.toISOString(),
    };
}

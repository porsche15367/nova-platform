import { alias } from 'drizzle-orm/pg-core';
import { eq, type SQL } from 'drizzle-orm';
import type { LeadSummary } from '@nova/shared';
import type { DbOrTx } from '../database/db';
import { clients, leads, orgUnits, users } from '../database/schema';

const holder = alias(users, 'holder');
const sm = alias(users, 'sm');
const tl = alias(users, 'tl');
const salesman = alias(users, 'salesman');
const team = alias(orgUnits, 'team');

const ref = (id: string | null, name: string | null) => (id && name ? { id, name } : null);

/** Leads with their client and the people around them, shaped for the API. */
export async function selectLeadSummaries(
  db: DbOrTx,
  where: SQL | undefined,
  opts: { orderBy?: SQL | SQL[]; limit?: number; offset?: number } = {},
): Promise<LeadSummary[]> {
  let q = db
    .select({
      lead: leads,
      client: { id: clients.id, name: clients.name, phone: clients.phoneDisplay },
      holderName: holder.name,
      smName: sm.name,
      tlName: tl.name,
      salesmanName: salesman.name,
      teamName: team.name,
    })
    .from(leads)
    .innerJoin(clients, eq(clients.id, leads.clientId))
    .leftJoin(holder, eq(holder.id, leads.holderUserId))
    .leftJoin(sm, eq(sm.id, leads.salesManagerId))
    .leftJoin(tl, eq(tl.id, leads.teamLeaderId))
    .leftJoin(salesman, eq(salesman.id, leads.salesmanId))
    .leftJoin(team, eq(team.id, leads.teamId))
    .where(where)
    .$dynamic();
  if (opts.orderBy) q = q.orderBy(...(Array.isArray(opts.orderBy) ? opts.orderBy : [opts.orderBy]));
  q = q.limit(Math.min(opts.limit ?? 100, 500));
  if (opts.offset) q = q.offset(opts.offset);
  const rows = await q;
  return rows.map((r) => {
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
      lastActionAt: l.lastActionAt?.toISOString() ?? null,
      createdAt: l.createdAt.toISOString(),
    };
  });
}

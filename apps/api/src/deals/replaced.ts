import { and, eq, inArray, lte, ne, or, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { Db } from '../database/db';
import { deals } from '../database/schema';

type DealRow = typeof deals.$inferSelect;
type Unit = Pick<DealRow, 'leadId' | 'propertyId' | 'unit'>;

/** The done deal that may have replaced a reservation. Same columns as deals, so AccessService.dealScope can take it. */
export const laterDeal = alias(deals, 'later') as unknown as typeof deals;

const typed = (d: typeof deals) => sql`lower(trim(${d.unit}))`;

/**
 * True for every deal except a reservation this lead went on to buy: that sale is the done deal, and counting or listing
 * both would show it twice. If Finance cancels the done deal, the reservation stands again by itself.
 * The same unit is the same Inventory unit, or the same typed name when either deal has no Inventory unit.
 * asOf ignores done deals made after it, for a list frozen at that time. seen limits it to done deals the viewer can see,
 * so nobody loses sight of their own reservation because a colleague closed it.
 * For a WHERE clause only: in a select field of a one-table query Drizzle drops the table names, which breaks the match.
 */
export function notReplaced(o: { asOf?: Date; seen?: SQL } = {}): SQL {
  const l = laterDeal;
  const match = and(
    eq(l.companyId, deals.companyId),
    eq(l.leadId, deals.leadId),
    eq(l.kind, 'DONE_DEAL'),
    ne(l.financeStatus, 'CANCELLED'),
    or(eq(l.propertyId, deals.propertyId), and(sql`(${l.propertyId} is null or ${deals.propertyId} is null)`, eq(typed(l), typed(deals)))),
    o.asOf ? lte(l.createdAt, o.asOf) : undefined,
    o.seen,
  );
  return sql`not (${deals.kind} = 'RESERVATION' and exists (select 1 from ${deals} "later" where ${match}))`;
}

const name = (d: Unit) => d.unit.trim().toLowerCase();
export const sameUnit = (a: Unit, b: Unit) =>
  a.leadId === b.leadId && (a.propertyId && b.propertyId ? a.propertyId === b.propertyId : name(a) === name(b));

/** The live reservations behind these done deals, newest first; pair them up with sameUnit. */
export async function reservationsBehind(db: Db, companyId: string, done: DealRow[]): Promise<DealRow[]> {
  const leadIds = [...new Set(done.filter((d) => d.kind === 'DONE_DEAL' && d.financeStatus !== 'CANCELLED').map((d) => d.leadId))];
  if (!leadIds.length) return [];
  return db
    .select()
    .from(deals)
    .where(and(eq(deals.companyId, companyId), inArray(deals.leadId, leadIds), eq(deals.kind, 'RESERVATION'), ne(deals.financeStatus, 'CANCELLED')))
    .orderBy(sql`${deals.createdAt} desc`);
}

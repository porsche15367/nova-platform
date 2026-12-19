import type { LeadEventType } from '@nova/shared';
import type { DbOrTx } from '../database/db';
import { leadEvents } from '../database/schema';

/** Append to a lead's history. History is never edited; a trigger in the database enforces it. */
export async function logEvent(
  db: DbOrTx,
  e: { companyId: string; leadId: string; type: LeadEventType; actorUserId: string | null; data?: Record<string, unknown> },
) {
  await db.insert(leadEvents).values({ ...e, data: e.data ?? {} });
}

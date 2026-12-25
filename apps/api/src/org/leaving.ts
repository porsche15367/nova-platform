import { ConflictException } from '@nestjs/common';
import type { HandoverChoice, HandoverPlan, Role } from '@nova/shared';
import type { DbOrTx, Tx } from '../database/db';

/** Who is leaving: a login turned off in every company, or one place in one company. */
export interface Leaving {
  userId: string;
  place?: { companyId: string; orgUnitId: string; role: Role };
}

/** Timers and alerts, for after the commit. */
export type AfterCommit = () => Promise<void>;
export const nothingAfter: AfterCommit = async () => {};

/**
 * What the sales module does when someone leaves: say what they still hold, and pass it on.
 * The org module never imports sales (a company can run without it), so sales registers itself here.
 */
export interface LeavingHandler {
  plan(db: DbOrTx, who: Leaving): Promise<HandoverPlan>;
  /** Moves the open work inside the caller's transaction. Call what it returns after the commit. */
  handOver(tx: Tx, who: Leaving, choice: HandoverChoice, byUserId: string): Promise<AfterCommit>;
}

/** Open leads and someone to take them, but nobody said who: the screen asks, and sends the answer with the same call. */
export function askWhoTakesThem(plan: HandoverPlan): ConflictException {
  return new ConflictException({
    code: 'OPEN_LEADS',
    message: `This person still holds ${plan.openLeads} open ${plan.openLeads === 1 ? 'lead' : 'leads'}. Choose who takes them`,
    plan,
  });
}

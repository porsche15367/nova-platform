import { ConflictException } from '@nestjs/common';
import type { HandoverChoice, HandoverPlan, Role } from '@nova/shared';
import type { Actor } from '../auth/actor';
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

/** A change in the org chart that HR has to follow up: a new role, or someone who can no longer work in the company. */
export interface StaffChange {
  userId: string;
  /** The company it happened in, or every company of theirs when the login goes. */
  companyId?: string;
  /** The new role and where. Left out when they can't work any more. */
  moved?: { role: Role; unit: string };
}
/** HR registers itself here, the way sales does above. Called after the commit. */
export type StaffHandler = (by: Actor, change: StaffChange) => Promise<void>;

/** Open leads and someone to take them, but nobody said who: the screen asks, and sends the answer with the same call. */
export function askWhoTakesThem(plan: HandoverPlan): ConflictException {
  return new ConflictException({
    code: 'OPEN_LEADS',
    message: `This person still holds ${plan.openLeads} open ${plan.openLeads === 1 ? 'lead' : 'leads'}. Choose who takes them`,
    plan,
  });
}

import type { PersonRef } from './api-types';

/** Who takes someone's open leads when their login or place is turned off. */
export const HANDOVER_CHOICES = ['MANAGER', 'TEAM'] as const;
export type HandoverChoice = (typeof HANDOVER_CHOICES)[number];

/** What is left to hand over, and who could take it. Counts cover every company the person works in. */
export interface HandoverPlan {
  openLeads: number;
  /** Their team leader, or a team leader's sales manager. Null when there is none to take them. */
  manager: PersonRef | null;
  /** How many teammates would share them. 0 when there is nobody. */
  teammates: number;
}

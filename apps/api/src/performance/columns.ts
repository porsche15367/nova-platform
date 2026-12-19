import type { LeadAction } from '@nova/shared';
import { performanceDaily } from '../database/schema';

export const ACTION_COLUMN = {
  CALL_BACK: performanceDaily.callBack,
  INTERESTED: performanceDaily.interested,
  MEETING: performanceDaily.meeting,
  NOT_INTERESTED: performanceDaily.notInterested,
  NOT_REACHABLE: performanceDaily.notReachable,
  RESERVATION: performanceDaily.reservation,
  DONE_DEAL: performanceDaily.doneDeal,
} satisfies Record<LeadAction, unknown>;

export const ACTION_KEY = {
  CALL_BACK: 'callBack',
  INTERESTED: 'interested',
  MEETING: 'meeting',
  NOT_INTERESTED: 'notInterested',
  NOT_REACHABLE: 'notReachable',
  RESERVATION: 'reservation',
  DONE_DEAL: 'doneDeal',
} as const satisfies Record<LeadAction, string>;

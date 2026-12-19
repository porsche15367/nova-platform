import type { LeadAction, PerformanceCounts } from '@nova/shared';

export const ACTION_KEY: Record<LeadAction, keyof PerformanceCounts> = {
  CALL_BACK: 'callBack',
  INTERESTED: 'interested',
  MEETING: 'meeting',
  NOT_INTERESTED: 'notInterested',
  NOT_REACHABLE: 'notReachable',
  RESERVATION: 'reservation',
  DONE_DEAL: 'doneDeal',
};

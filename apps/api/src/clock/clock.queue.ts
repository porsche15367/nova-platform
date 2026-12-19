export const CLOCK_QUEUE = 'lead-clock';

export type ClockJob =
  | { name: 'expire'; data: { leadId: string; seq: number } }
  | { name: 'auto-switch'; data: { leadId: string; seq: number; level: number } }
  | { name: 'callback-due'; data: { leadId: string; seq: number; actionId: string } }
  | { name: 'callback-missed'; data: { leadId: string; actionId: string } };

/** BullMQ job ids can't contain ':'. One id per lead and hand-off makes adding a job idempotent. */
export const jobId = {
  expire: (leadId: string, seq: number) => `expire_${leadId}_${seq}`,
  autoSwitch: (leadId: string, seq: number, level: number) => `auto_${leadId}_${seq}_${level}`,
  callback: (actionId: string) => `callback_${actionId}`,
  callbackMissed: (actionId: string) => `callbackmissed_${actionId}`,
};

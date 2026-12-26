import { fmtTime, type AttendanceDay, type AttendanceState } from '@nova/shared';
import { clockOf } from '../../core/hr';
import type { I18n } from '../../core/i18n';

export const STATE_CHIP: Record<AttendanceState, string> = {
  PRESENT: 'bg-positive-soft! text-positive!',
  LATE: 'bg-clock-soft! text-clock-ink!',
  EXCUSED: 'bg-action-soft! text-action!',
  LEAVE: 'bg-action-soft! text-action!',
  ABSENT: 'bg-urgent-soft! text-urgent!',
  NOT_YET: '',
  OFF: '',
  NO_LOGIN: '',
  FREE: '',
};

/** "09:05 – 17:10", or when they came while they are still in. */
export function timesOf(i: I18n, d: Pick<AttendanceDay, 'checkIn' | 'checkOut'>): string {
  if (!d.checkIn) return '';
  return d.checkOut ? `${clockOf(i, d.checkIn)} – ${clockOf(i, d.checkOut)}` : clockOf(i, d.checkIn);
}

/** What else there is to say about a day, a line each. */
export function notesOf(i: I18n, d: AttendanceDay, over: boolean): string[] {
  const facts = [
    d.late ? i.t('hr.att.lateBy', { n: i.dur(d.late) }) : '',
    d.early ? i.t('hr.att.earlyBy', { n: i.dur(d.early) }) : '',
    over && d.checkIn && !d.checkOut ? i.t('hr.att.noOut') : '',
  ].filter(Boolean);
  return [
    facts.join(' · '),
    d.leave ? i.t(`hr.time.kind.${d.leave}`) : '',
    d.holiday ? i.t('hr.att.holiday', { name: d.holiday }) : '',
    d.meeting ? i.t('hr.att.atMeeting', { client: d.meeting.client, time: fmtTime(d.meeting.at, i.locale) }) : '',
    d.fix ? i.t('hr.att.byHr', { by: d.fix.by, reason: d.fix.reason }) : '',
  ].filter(Boolean);
}

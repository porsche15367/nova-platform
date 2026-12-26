import type { PersonRef } from './api-types';
import type { AttendanceDay } from './attendance';
import type { Words } from './alert-text';
import { FINANCE_ERRORS, type FinanceError } from './finance';
import { fmtDay, fmtMonth, fmtTime, type Locale } from './format';
import { HR_ERRORS, type HrError } from './hr';
import type { LeaveItem } from './leave';
import type { AdvanceItem, PayLine } from './payroll';

/** How the HR module reads in the web and mobile apps: the same sentences, whatever draws them. */

/** Good news, something that waits, bad news, or nothing special. Each app has its own colours for them. */
export type HrTone = 'good' | 'wait' | 'bad' | 'plain';

/** Today where the company works, whatever the device's clock is set to. */
export function cairoToday(at = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
}

/** HH:MM written the way every other time in Nova is. */
export function fmtClock(time: string, locale: Locale): string {
  const [h, m] = time.split(':').map(Number);
  return new Intl.DateTimeFormat(locale === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB', { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' }).format(new Date(Date.UTC(2000, 0, 1, h, m)));
}

interface Refusal {
  code?: string;
  meters?: number;
  office?: string;
  left?: number;
  day?: string;
}
/** A refusal by HR, or by the books payroll works on, in the reader's language. Null when the server gave no code we know. */
export function hrErrorText(i: Words, body: unknown): string | null {
  const b = (body ?? {}) as Refusal;
  if (HR_ERRORS.includes(b.code as HrError)) {
    const m = b.meters ?? 0;
    const far = m < 1000 ? i.t('hr.att.meters', { n: m }) : i.t('hr.att.km', { n: (m / 1000).toFixed(1) });
    return i.t(`hr.err.${b.code}`, { far, office: b.office ?? '', left: b.left ?? 0, day: b.day ? fmtDay(b.day, i.locale) : '' });
  }
  return FINANCE_ERRORS.includes(b.code as FinanceError) ? i.t(`fin.err.${b.code}`) : null;
}

export const daysText = (i: Words, n: number) => (n === 1 ? i.t('hr.time.day1') : i.t('hr.time.days', { n }));

/** "5 Jan – 8 Jan", or the hours of a permission. */
export function leaveDates(i: Words, r: Pick<LeaveItem, 'from' | 'to' | 'startsAt' | 'endsAt'>): string {
  const day = (d: string) => fmtDay(d, i.locale);
  if (r.startsAt && r.endsAt) return `${day(r.from)}, ${fmtClock(r.startsAt, i.locale)} – ${fmtClock(r.endsAt, i.locale)}`;
  return r.from === r.to ? day(r.from) : `${day(r.from)} – ${day(r.to)}`;
}

export function leaveStatus(i: Words, r: Pick<LeaveItem, 'status'> & { manager: PersonRef | null }): { text: string; tone: HrTone } {
  const tone = r.status === 'APPROVED' ? 'good' : r.status === 'REJECTED' ? 'bad' : r.status === 'CANCELLED' ? 'plain' : 'wait';
  // With no manager to ask, HR answers.
  return { text: i.t(`hr.time.status.${r.status === 'MANAGER' && !r.manager ? 'HR' : r.status}`, { name: r.manager?.name ?? '' }), tone };
}
/** A request can be taken back until it is answered, and an approved one until it starts. */
export const canTakeBackLeave = (r: Pick<LeaveItem, 'status' | 'from'>, today = cairoToday()) => r.status === 'MANAGER' || r.status === 'HR' || (r.status === 'APPROVED' && r.from > today);
/** A medical note or another paper can still come after the request. */
export const canAddLeavePaper = (r: Pick<LeaveItem, 'status' | 'kind' | 'paper'>) => !r.paper && ['SICK', 'OTHER', 'MATERNITY'].includes(r.kind) && r.status !== 'REJECTED' && r.status !== 'CANCELLED';

/** "09:05 – 17:10", or when they came while they are still in. */
export function attendanceTimes(i: Words, d: Pick<AttendanceDay, 'checkIn' | 'checkOut'>): string {
  if (!d.checkIn) return '';
  return d.checkOut ? `${fmtClock(d.checkIn, i.locale)} – ${fmtClock(d.checkOut, i.locale)}` : fmtClock(d.checkIn, i.locale);
}
/** What else there is to say about a day, a line each. */
export function attendanceNotes(i: Words & { dur: (minutes: number) => string }, d: AttendanceDay, over: boolean): string[] {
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

export const payLineNote = (i: Words, l: PayLine): string => (l.kind === 'CORRECTION' && l.note ? i.t('hr.payroll.forMonth', { month: fmtMonth(l.note, i.locale) }) : (l.note ?? ''));
export const payLineCount = (i: Words, l: PayLine): string => (l.count ? i.t(l.kind === 'LATE' ? 'hr.payroll.minutes' : 'hr.payroll.days1', { n: l.count }) : '');

export function advanceStatus(i: Words, a: Pick<AdvanceItem, 'status' | 'payment' | 'left'>): { text: string; tone: HrTone } {
  const p = a.payment?.status;
  const key = a.status !== 'AGREED' ? a.status : !p ? 'AGREED' : p === 'PAID' ? (a.left ? 'PAID' : 'DONE') : p === 'APPROVED' ? 'TOPAY' : 'APPROVAL';
  return { text: i.t(`hr.payroll.adv.${key}`), tone: key === 'REJECTED' ? 'bad' : key === 'CANCELLED' || key === 'DONE' ? 'plain' : key === 'PAID' || key === 'TOPAY' ? 'good' : 'wait' };
}

import { FINANCE_ERRORS, fmtDay, HR_ERRORS, type CheckInput, type FinanceError, type HrError, type LeaveItem } from '@nova/shared';
import { ApiError, errorMessage } from './api';
import type { I18n } from './i18n';

/** Why the browser gave no location. */
class NoLocation extends Error {
  constructor(readonly why: 'locDenied' | 'locOff') {
    super(why);
  }
}

/** A refusal by HR in the reader's language; anything else as the server said it. */
export function hrMessage(i: I18n, e: unknown): string {
  if (e instanceof NoLocation) return i.t(`hr.err.${e.why}`);
  const body = e instanceof ApiError ? (e.body as { code?: HrError | FinanceError; meters?: number; office?: string; left?: number; day?: string } | undefined) : undefined;
  // Payroll works on the books, which have refusals of their own.
  if (body?.code && !HR_ERRORS.includes(body.code as HrError) && FINANCE_ERRORS.includes(body.code as FinanceError)) return i.t(`fin.err.${body.code}`);
  return body?.code && HR_ERRORS.includes(body.code as HrError) ? i.t(`hr.err.${body.code}`, { far: farOf(i, body.meters ?? 0), office: body.office ?? '', left: body.left ?? 0, day: body.day ? dayOf(i, body.day) : '' }) : errorMessage(e);
}

const farOf = (i: I18n, m: number) => (m < 1000 ? i.t('hr.att.meters', { n: m }) : i.t('hr.att.km', { n: (m / 1000).toFixed(1) }));

export const dayOf = (i: I18n, day: string) => fmtDay(day, i.locale);

export const daysText = (i: I18n, n: number) => (n === 1 ? i.t('hr.time.day1') : i.t('hr.time.days', { n }));

/** "5 Jan – 8 Jan", or the hours of a permission. */
export function leaveDates(i: I18n, r: Pick<LeaveItem, 'from' | 'to' | 'startsAt' | 'endsAt'>): string {
  if (r.startsAt && r.endsAt) return `${dayOf(i, r.from)}, ${clockOf(i, r.startsAt)} – ${clockOf(i, r.endsAt)}`;
  return r.from === r.to ? dayOf(i, r.from) : `${dayOf(i, r.from)} – ${dayOf(i, r.to)}`;
}

export function leaveStatus(i: I18n, r: LeaveItem): { text: string; chip: string } {
  const chip = r.status === 'APPROVED' ? 'bg-positive-soft! text-positive!' : r.status === 'REJECTED' ? 'bg-urgent-soft! text-urgent!' : r.status === 'CANCELLED' ? '' : 'bg-clock-soft! text-clock-ink!';
  // With no manager to ask, HR answers.
  return { text: i.t(`hr.time.status.${r.status === 'MANAGER' && !r.manager ? 'HR' : r.status}`, { name: r.manager?.name ?? '' }), chip };
}

/** Today where the company works, whatever the laptop's clock is set to. */
export function today(at = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
}

/** HH:MM written the way every other time in Nova is. */
export function clockOf(i: I18n, time: string): string {
  const [h, m] = time.split(':').map(Number);
  return new Intl.DateTimeFormat(i.locale === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB', { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' }).format(new Date(Date.UTC(2000, 0, 1, h, m)));
}

const DEVICE = 'nova_device';
/** A random mark for this browser, so HR notices one phone checking in for two people. */
function device(): string | undefined {
  try {
    const known = localStorage.getItem(DEVICE);
    if (known) return known;
    const made = crypto.randomUUID();
    localStorage.setItem(DEVICE, made);
    return made;
  } catch {
    return undefined;
  }
}

/** Asks the browser where this device is, once. */
export async function whereAmI(): Promise<CheckInput> {
  if (!('geolocation' in navigator)) throw new NoLocation('locOff');
  const p = await new Promise<GeolocationPosition>((ok, no) =>
    navigator.geolocation.getCurrentPosition(ok, (e) => no(new NoLocation(e.code === e.PERMISSION_DENIED ? 'locDenied' : 'locOff')), { enableHighAccuracy: true, timeout: 20_000, maximumAge: 0 }),
  );
  return { lat: p.coords.latitude, lng: p.coords.longitude, accuracy: Math.round(p.coords.accuracy), device: device() };
}

export const mapLink = (p: { lat: number; lng: number }) => `https://www.google.com/maps?q=${p.lat},${p.lng}`;

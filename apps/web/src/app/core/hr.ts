import { fmtDay, HR_ERRORS, type CheckInput, type HrError } from '@nova/shared';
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
  const body = e instanceof ApiError ? (e.body as { code?: HrError; meters?: number; office?: string } | undefined) : undefined;
  return body?.code && HR_ERRORS.includes(body.code) ? i.t(`hr.err.${body.code}`, { far: farOf(i, body.meters ?? 0), office: body.office ?? '' }) : errorMessage(e);
}

const farOf = (i: I18n, m: number) => (m < 1000 ? i.t('hr.att.meters', { n: m }) : i.t('hr.att.km', { n: (m / 1000).toFixed(1) }));

export const dayOf = (i: I18n, day: string) => fmtDay(day, i.locale);

/** Today where the company works, whatever the laptop's clock is set to. */
export function today(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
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

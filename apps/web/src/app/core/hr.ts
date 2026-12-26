import { cairoToday, daysText, fmtClock, fmtDay, hrErrorText, leaveDates, leaveStatus as statusOf, type CheckInput, type HrTone, type LeaveItem } from '@nova/shared';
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
  return (e instanceof ApiError && hrErrorText(i, e.body)) || errorMessage(e);
}

export const dayOf = (i: I18n, day: string) => fmtDay(day, i.locale);

/** How good and bad news look in a chip. */
export const TONE_CHIP: Record<HrTone, string> = {
  good: 'bg-positive-soft! text-positive!',
  wait: 'bg-clock-soft! text-clock-ink!',
  bad: 'bg-urgent-soft! text-urgent!',
  plain: '',
};

export function leaveStatus(i: I18n, r: LeaveItem): { text: string; chip: string } {
  const { text, tone } = statusOf(i, r);
  return { text, chip: TONE_CHIP[tone] };
}

export { cairoToday as today, daysText, leaveDates };

export const clockOf = (i: I18n, time: string) => fmtClock(time, i.locale);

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

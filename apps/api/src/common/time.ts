import { env } from '../config/env';

/** YYYY-MM-DD in the business time zone. */
export function businessDay(d: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: env().BUSINESS_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

/** HH:MM in the business time zone. */
export function businessTime(d: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone: env().BUSINESS_TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d);
}

export function addDays(day: string, n: number): string {
  const d = new Date(day + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function minutesFromNow(min: number, from: Date = new Date()): Date {
  return new Date(from.getTime() + min * 60_000);
}

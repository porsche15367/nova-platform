import { describe, expect, it } from 'vitest';
import { attendanceTimes, cairoToday, canTakeBackLeave, fmtClock, hrErrorText, leaveDates, leaveStatus, wordsFor } from './index';

const en = wordsFor('en');

describe('HR in words', () => {
  it('says a refusal with its facts, and nothing for a code it does not know', () => {
    expect(hrErrorText(en, { code: 'FAR', meters: 2340, office: 'Head office' })).toContain('2.3 km from Head office');
    expect(hrErrorText(en, { code: 'FAR', meters: 240, office: 'Head office' })).toContain('240 m');
    expect(hrErrorText(en, { code: 'SOMETHING' })).toBeNull();
    expect(hrErrorText(en, undefined)).toBeNull();
  });
  it('writes the days or the hours of a request', () => {
    const day = { from: '2027-01-03', to: '2027-01-05', startsAt: null, endsAt: null };
    expect(leaveDates(en, day)).toBe('3 Jan 2027 – 5 Jan 2027');
    expect(leaveDates(en, { ...day, to: day.from })).toBe('3 Jan 2027');
    expect(leaveDates(en, { ...day, to: day.from, startsAt: '09:00', endsAt: '11:30' })).toBe('3 Jan 2027, 9:00 – 11:30');
  });
  it('names HR when no manager is there to answer', () => {
    expect(leaveStatus(en, { status: 'MANAGER', manager: null })).toEqual({ text: 'Waiting for HR', tone: 'wait' });
    expect(leaveStatus(en, { status: 'MANAGER', manager: { id: 'm', name: 'Mahmoud' } }).text).toBe('Waiting for Mahmoud');
  });
  it('takes an approved request back only before it starts', () => {
    expect(canTakeBackLeave({ status: 'APPROVED', from: '2027-01-03' }, '2027-01-02')).toBe(true);
    expect(canTakeBackLeave({ status: 'APPROVED', from: '2027-01-03' }, '2027-01-03')).toBe(false);
    expect(canTakeBackLeave({ status: 'REJECTED', from: '2027-01-03' }, '2027-01-02')).toBe(false);
  });
  it('counts days in Cairo and keeps digits western', () => {
    expect(cairoToday(new Date('2026-12-31T22:30:00Z'))).toBe('2027-01-01');
    expect(fmtClock('17:05', 'ar')).toMatch(/5:05/);
    expect(attendanceTimes(en, { checkIn: '09:05', checkOut: null })).toBe('9:05');
  });
});

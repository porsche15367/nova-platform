import { describe, expect, it } from 'vitest';
import { alertText, wordsFor } from './alert-text';
import { accruedDays } from './leaving';

describe('unused leave of the last year', () => {
  it('counts the part of the year that was worked, first and last day included', () => {
    expect(accruedDays(21, '2026-01-01', '2027-01-01', '2026-12-31')).toBe(2100);
    expect(accruedDays(21, '2026-01-01', '2027-01-01', '2026-01-01')).toBe(6);
    expect(accruedDays(21, '2026-01-01', '2027-01-01', '2027-06-30')).toBe(2100);
    expect(accruedDays(21, '2026-01-01', '2027-01-01', '2025-12-01')).toBe(0);
  });
});

describe('alerts about joining and leaving', () => {
  const say = (type: string, data: Record<string, unknown>) => alertText(wordsFor('en'), { type, data, title: 'old', body: 'old' } as never);
  it('reads in full without a person’s name', () => {
    expect(say('LETTER_READY', { letter: 'SALARY' })).toEqual({ title: 'Your letter is ready', body: 'Salary letter. Collect it from HR.' });
    expect(say('PROPERTY_GIVEN', { item: 'Laptop' }).title).toBe('Did you receive this: Laptop?');
    expect(say('RESIGNATION_ACCEPTED', { day: '2027-03-26' }).body).toBe('Your last day is 26 Mar 2027.');
    expect(say('LEAVING_SET', { name: 'Dina', day: '2027-03-26' })).toEqual({ title: 'Dina is leaving', body: 'Their last day is 26 Mar 2027.' });
  });
});

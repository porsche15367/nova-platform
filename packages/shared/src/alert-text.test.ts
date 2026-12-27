import { describe, expect, it } from 'vitest';
import { alertText, wordsFor } from './alert-text';
import { SALARIES_PAYEE, salariesMemo, savedText } from './saved-text';
import type { NotificationItem } from './api-types';

const read = (type: NotificationItem['type'], data: Record<string, unknown>) => alertText(wordsFor('ar'), { type, data, title: 'fallback', body: 'fallback' } as never);

describe('commission alerts', () => {
  it('read in the reader’s language', () => {
    const due = read('COMMISSION_DUE', { developer: 'Emaar', code: 'A-1', amount: 100, day: '2027-01-05' });
    expect(due.title).toBe('هل دفع Emaar لنوفا؟');
    expect(due.body).toContain('A-1');
    expect(read('COMMISSION_MANY', { n: 5 }).title).toContain('5');
    expect(read('RATE_TO_APPROVE', { shareRole: 'SALESMAN', percent: '20%', reason: 'x' }).body).not.toMatch(/fallback|SALESMAN|\{/);
    expect(read('RATE_APPROVED', { name: 'Youssef', percent: '20%' }).body).toContain('Youssef');
  });
});

describe('alerts about someone’s own work', () => {
  it('read in the reader’s language when they carry only a day or an amount', () => {
    const facts = { myWork: true, day: '2026-12-26', by: 'Yasmin', reason: null, amount: 100_00 };
    for (const type of ['CHECK_IN_REMINDER', 'CHECK_OUT_REMINDER', 'FIX_APPROVED', 'FIX_REJECTED', 'ATTENDANCE_CHANGED', 'RESIGNATION_ACCEPTED', 'RESIGNATION_REFUSED', 'SHARE_TO_APPROVE'] as const) {
      const t = read(type, facts);
      expect(`${t.title} ${t.body}`, type).not.toMatch(/fallback|\{|undefined/);
    }
    // An alert that names someone still needs the name.
    expect(read('SALARY_APPROVED', { day: '2026-12-26' }).title).toBe('fallback');
  });
});

describe('texts Nova saves', () => {
  const [ar, en] = [wordsFor('ar'), wordsFor('en')];
  it('are shown in the reader’s language, and typed ones as they are', () => {
    for (let m = 1; m <= 12; m++) expect(savedText(en, salariesMemo(`2026-${String(m).padStart(2, '0')}`))).toBe(salariesMemo(`2026-${String(m).padStart(2, '0')}`));
    expect(savedText(ar, salariesMemo('2026-12'))).toBe('رواتب ديسمبر 2026');
    expect(savedText(ar, SALARIES_PAYEE)).toBe('الموظفون');
    expect(savedText(ar, 'Advance to Mona Ashraf')).toBe('سلفة إلى Mona Ashraf');
    expect(savedText(ar, `${SALARIES_PAYEE}: ${salariesMemo('2026-12')}`)).toBe('الموظفون: رواتب ديسمبر 2026');
    expect(savedText(en, 'سلفة إلى منى')).toBe('Advance to منى');
    for (const typed of ['Salaries of everyone 2026', 'Maadi: rent: December', 'Office rent', 'Employees lunch']) expect(savedText(ar, typed)).toBe(typed);
  });
});

describe('lead follow-up alerts', () => {
  it('say when and where, in the reader’s language', () => {
    const lead = { client: 'Mona', propertyType: 'VILLA', holder: 'Omar', meetingAt: '2026-12-28T15:00:00Z' };
    const soon = read('MEETING_DUE', { ...lead, meetingPlace: 'SITE' });
    expect(soon.title).toContain('Mona');
    expect(soon.body).toContain('في الموقع');
    for (const type of ['MEETING_DUE', 'MEETING_MISSED', 'NOT_REACHABLE_LIMIT', 'LEADS_HANDED_MANY'] as const) {
      const t = read(type, { ...lead, n: 3 });
      expect(`${t.title} ${t.body}`, type).not.toMatch(/fallback|VILLA|\{|undefined/);
    }
    expect(read('LEADS_HANDED_MANY', { n: 3, holder: 'Omar' }).title).toMatch(/Omar.*3/);
  });
});

describe('alerts about something that would otherwise be left with nobody', () => {
  it('read in both languages with every word filled in', () => {
    const facts = { client: 'Mona', code: 'A-1', by: 'Yasmin', reason: 'x', n: 3, holder: 'Omar', payee: 'Karim', amount: 100_00, month: '2026-12', name: 'Omar', day: '2026-12-26', until: '2026-12-28', request: 'LEAVE' };
    for (const type of ['DEAL_CANCELLED', 'DEAL_RESTORED', 'LEADS_LEFT', 'APPROVER_MISSING', 'MONTH_REOPENED', 'PAYROLL_TAKEN_BACK', 'LEAVE_COVER', 'REQUEST_WAITING'] as const)
      for (const lang of ['ar', 'en'] as const) {
        const t = alertText(wordsFor(lang), { type, data: facts, title: 'fallback', body: 'fallback' } as never);
        expect(`${t.title} ${t.body}`, `${type} ${lang}`).not.toMatch(/fallback|\{|undefined|LEAVE/);
      }
  });
});

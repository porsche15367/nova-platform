import { describe, expect, it } from 'vitest';
import { alertText, wordsFor } from './alert-text';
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

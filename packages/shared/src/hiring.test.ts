import { expect, it } from 'vitest';
import { alertText, wordsFor } from './alert-text';
import { phoneKey } from './hiring';

it('knows the same phone however it is written', () => {
  expect(phoneKey('+20 100 777-8899')).toBe(phoneKey('01007778899'));
  expect(phoneKey('01007778898')).not.toBe(phoneKey('01007778899'));
});

it('says who thought what, and where the interview is', () => {
  const say = (type: string, data: object) => alertText(wordsFor('en'), { type, data, title: 'old', body: 'old' } as never);
  expect(say('INTERVIEW_ANSWERED', { name: 'Nour', by: 'Omar', verdict: 'YES', reason: 'Good.' })).toEqual({ title: 'Omar met Nour: Hire', body: 'Good' });
  expect(say('HIRE_ASKED', { job: 'Accountant', by: 'Omar', reason: 'More work' })).toEqual({ title: 'Hire for Accountant?', body: 'Omar: More work' });
  expect(say('INTERVIEW_SET', { name: 'Nour', job: 'Accountant', meetingAt: '2026-12-27T10:00:00Z', room: 'Room 2' }).body).toContain('Room 2. For Accountant');
});

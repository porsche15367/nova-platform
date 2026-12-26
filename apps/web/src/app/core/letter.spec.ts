import type { LetterDetail } from '@nova/shared';
import { letterGaps, letterText } from './letter';

const letter = (x: Partial<LetterDetail> = {}): LetterDetail => ({
  id: '1', employeeId: '2', name: 'Mona Ashraf', kind: 'SALARY', language: 'en', addressedTo: 'CIB', status: 'ASKED', askedAt: '2026-12-26T10:00:00Z', dueOn: '2027-01-10', note: null,
  company: 'Nova', nameAr: null, idNumber: '29501010100019', jobTitle: 'Property consultant', startDate: '2025-03-22', leftOn: null, salary: 1150000, ...x,
});

describe('letters from HR', () => {
  it('says the salary and that the person still works here', () => {
    const t = letterText(letter(), '2026-12-26');
    expect(t.to).toBe('To: CIB');
    expect(t.body[0]).toBe('Nova certifies that Mona Ashraf, ID number 29501010100019, has worked with us as Property consultant since 22 Mar 2025 and still does.');
    expect(t.body[1]).toContain('EGP 11,500.00');
  });
  it('says when someone left, and keeps the salary out of a certificate', () => {
    const t = letterText(letter({ kind: 'EXPERIENCE', leftOn: '2026-12-01', salary: null }), '2026-12-26');
    expect(t.body[0]).toContain('from 22 Mar 2025 to 1 Dec 2026');
    expect(t.body.join()).not.toContain('EGP');
  });
  it('asks for what the file is missing before it can be signed', () => {
    expect(letterGaps(letter())).toEqual([]);
    expect(letterGaps(letter({ language: 'ar', salary: null }))).toEqual(['nameAr', 'salary']);
    expect(letterGaps(letter({ kind: 'EXPERIENCE' }))).toEqual(['leftOn']);
  });
});

import type { PropertyItem } from '@nova/shared';
import { translator } from '@/lib/i18n';
import { digits, grouped, missingReason, planChoice } from '@/features/leads/outcome-rules';

const en = translator('en');
const unit = { id: 'u1', price: 3_650_000 } as PropertyItem;
const page = { id: 'p', fileName: 'p.jpg' };

describe('Record outcome rules', () => {
  it('asks for an outcome first', () => {
    expect(missingReason(en, { action: null, at: null, unit: null, value: 0, pages: [] })).toBe(
      'Pick what happened',
    );
  });

  it('needs a date and time for a callback', () => {
    expect(missingReason(en, { action: 'CALL_BACK', at: null, unit: null, value: 0, pages: [] })).toBe(
      'Pick a date and time',
    );
    expect(
      missingReason(en, { action: 'CALL_BACK', at: new Date(), unit: null, value: 0, pages: [] }),
    ).toBeNull();
  });

  it('needs a time still ahead and a place for a meeting', () => {
    const base = { action: 'MEETING' as const, at: null, unit: null, value: 0, pages: [] };
    const soon = new Date(Date.now() + 3_600_000);
    expect(missingReason(en, base)).toBe('Pick a date and time');
    expect(missingReason(en, { ...base, meetAt: new Date(Date.now() - 60_000), place: 'OFFICE' })).toBe(
      'Pick a time that is still ahead',
    );
    expect(missingReason(en, { ...base, meetAt: soon })).toBe('Pick where you meet');
    expect(missingReason(en, { ...base, meetAt: soon, place: 'OFFICE' })).toBeNull();
  });

  it('needs a reason for Not interested, and a note when it is Other', () => {
    const base = { action: 'NOT_INTERESTED' as const, at: null, unit: null, value: 0, pages: [] };
    expect(missingReason(en, base)).toBe('Pick the reason');
    expect(missingReason(en, { ...base, reason: 'PRICE' })).toBeNull();
    expect(missingReason(en, { ...base, reason: 'OTHER', note: ' ' })).toBe('Write the reason in the note');
  });

  it('asks what came of a past meeting before anything else', () => {
    const base = {
      action: 'INTERESTED' as const,
      at: null,
      unit: null,
      value: 0,
      pages: [],
      askResult: true,
    };
    expect(missingReason(en, base)).toBe('Say whether the meeting took place');
    expect(missingReason(en, { ...base, result: 'NO_SHOW' })).toBeNull();
  });

  it('needs a unit, a value and all 5 contract pages for a deal', () => {
    const base = { action: 'RESERVATION' as const, at: null };
    expect(missingReason(en, { ...base, unit: null, value: 0, pages: [] })).toBe('Pick a unit');
    expect(missingReason(en, { ...base, unit, value: 0, pages: [] })).toBe('Enter the deal value');
    expect(missingReason(en, { ...base, unit, value: 1, pages: [page, page, page, page, null] })).toBe(
      'Add page 5',
    );
    expect(missingReason(en, { ...base, unit, value: 1, pages: [null, page, null, page, null] })).toBe(
      'Add pages 1, 3 and 5',
    );
    expect(missingReason(en, { ...base, unit, value: 1, pages: [page, page, page, page, page] })).toBeNull();
  });

  it('asks for the payment plan only when the project has plans, and for a note when the contract differs', () => {
    const base = {
      action: 'DONE_DEAL' as const,
      at: null,
      unit,
      value: 1,
      pages: [page, page, page, page, page],
    };
    expect(missingReason(en, { ...base, plan: { key: '', note: '' } })).toBe('Choose the payment plan.');
    expect(missingReason(en, { ...base, plan: { key: 'other', note: ' ' } })).toBe(
      'Write what the contract says about payments.',
    );
    expect(missingReason(en, { ...base, plan: { key: 'same', note: '' } })).toBeNull();
    const day = new Date(2026, 11, 5);
    expect(planChoice(undefined, day)).toBeNull();
    expect(planChoice({ key: 'same', note: '' }, day)).toBeNull();
    expect(planChoice({ key: 'other', note: ' 10% down ' }, day)).toEqual({ note: '10% down' });
    expect(planChoice({ key: 'p1', note: '' }, day)).toEqual({ planId: 'p1', contractDate: '2026-12-05' });
  });

  it('reads the deal value from Arabic or Western digits and groups it', () => {
    expect(digits('٣٬٦٥٠٬٠٠٠')).toBe(3_650_000);
    expect(digits('3,650,000 EGP')).toBe(3_650_000);
    expect(grouped(3_650_000)).toBe('3,650,000');
  });
});

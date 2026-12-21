import { translator } from '@/lib/i18n';

describe('translator', () => {
  it('uses the shared words in English and Arabic', () => {
    expect(translator('en').t('leads.record')).toBe('Record outcome');
    expect(translator('ar').t('mobile.appName')).toBe('نوفا العقارية');
  });

  it('fills in values and keeps Western digits in Arabic', () => {
    expect(translator('en').t('leads.savedFor', { action: 'Interested', client: 'Mona' })).toBe(
      'Saved: Interested for Mona.',
    );
    expect(translator('ar').num(1250000)).toBe('1,250,000');
  });

  it('falls back to the key when a word is missing, so nothing shows blank', () => {
    expect(translator('en').t('nope.missing')).toBe('nope.missing');
  });

  it('formats durations the same way as the web', () => {
    expect(translator('en').dur(75)).toBe('1 h 15 m');
  });
});

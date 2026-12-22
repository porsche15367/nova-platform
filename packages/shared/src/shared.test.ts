import { describe, expect, it } from 'vitest';
import { normalizePhone, resolveRules, sumTargets, weekStart, canSeeLeadHistory, fmtAgo, fmtRelative, westernDigits } from './index';

describe('normalizePhone', () => {
  it('treats local, international and Arabic-digit forms as one number', () => {
    expect(normalizePhone('0100 482 1937')).toBe('201004821937');
    expect(normalizePhone('+20 100 482 1937')).toBe('201004821937');
    expect(normalizePhone('00201004821937')).toBe('201004821937');
    expect(normalizePhone('٠١٠٠٤٨٢١٩٣٧')).toBe('201004821937');
    expect(normalizePhone('1004821937')).toBe('201004821937'); // Excel dropped the leading 0
  });
});

describe('rules', () => {
  it('fills missing keys from defaults', () => {
    const r = resolveRules({ clockMinutes: 10, autoSwitch: { sameTeam: { enabled: true } } as never });
    expect(r.clockMinutes).toBe(10);
    expect(r.autoSwitch.sameTeam).toEqual({ enabled: true, afterMinutes: 0, maxSalesmen: 1 });
    expect(r.autoSwitch.otherUnit.enabled).toBe(false);
    expect(r.targets).toEqual({ interestedPerDay: 10, meetingsPerWeek: 5 });
  });
});

describe('targets', () => {
  it('adds up per headcount', () => {
    const seven = Array.from({ length: 7 }, () => ({ interestedPerDay: 10, meetingsPerWeek: 5 }));
    expect(sumTargets(seven)).toEqual({ interestedPerDay: 70, meetingsPerWeek: 35 });
  });
  it('weeks start on Saturday', () => {
    expect(weekStart('2026-12-19')).toBe('2026-12-19'); // Saturday
    expect(weekStart('2026-12-24')).toBe('2026-12-19'); // Thursday
    expect(weekStart('2026-12-18')).toBe('2026-12-12'); // Friday
  });
});

describe('history visibility', () => {
  it('hides history from salesmen only among sales roles', () => {
    expect(canSeeLeadHistory('SALESMAN')).toBe(false);
    expect(canSeeLeadHistory('TEAM_LEADER')).toBe(true);
    expect(canSeeLeadHistory('CEO')).toBe(true);
  });
});

describe('fmtRelative', () => {
  it('matches Intl.RelativeTimeFormat (which the phones lack) in both languages', () => {
    const rtf = {
      en: new Intl.RelativeTimeFormat('en', { numeric: 'auto' }),
      ar: new Intl.RelativeTimeFormat('ar-EG-u-nu-latn', { numeric: 'auto' }),
    };
    for (const locale of ['en', 'ar'] as const)
      for (const unit of ['minute', 'hour', 'day'] as const)
        for (let v = -400; v <= 400; v++)
          expect(fmtRelative(v, unit, locale), `${locale} ${v} ${unit}`).toBe(rtf[locale].format(v, unit));
  });

  it('fmtAgo works without Intl.RelativeTimeFormat', () => {
    const saved = Intl.RelativeTimeFormat;
    // @ts-expect-error simulating Hermes
    delete Intl.RelativeTimeFormat;
    try {
      expect(fmtAgo(new Date(Date.now() - 3 * 3600_000).toISOString(), 'en')).toBe('3 hours ago');
      expect(fmtAgo(new Date(Date.now() - 2 * 60_000).toISOString(), 'ar')).toBe('قبل دقيقتين');
    } finally {
      Intl.RelativeTimeFormat = saved;
    }
  });
});

describe('westernDigits', () => {
  it('turns Arabic-Indic and Persian digits into 0-9 and leaves the rest', () => {
    expect(westernDigits('٢٢ ديسمبر، ١١:٠٥ م')).toBe('22 ديسمبر، 11:05 م');
    expect(westernDigits('۱۲۳ abc 45')).toBe('123 abc 45');
  });
});

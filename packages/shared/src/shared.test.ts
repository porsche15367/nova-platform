import { describe, expect, it } from 'vitest';
import { normalizePhone, resolveRules, sumTargets, weekStart, canSeeLeadHistory } from './index';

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

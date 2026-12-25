import { describe, expect, it } from 'vitest';
import { AUDIT_GROUP_KEYS, AUDIT_GROUPS, auditChanges, DEFAULT_RULES, dictAr, dictEn, flatRules, resolveRules } from './index';

const lookup = (dict: unknown, path: string) => path.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], dict);

describe('record of admin changes', () => {
  it('keeps only what changed, and ignores the order of a list', () => {
    const before = flatRules(DEFAULT_RULES);
    const after = flatRules({ ...DEFAULT_RULES, coldCallsUseClock: true, alertRoles: [...DEFAULT_RULES.alertRoles].reverse(), recycleRoles: ['GM'] });
    expect(auditChanges(before, after)).toEqual([
      { field: 'coldCallsUseClock', from: false, to: true },
      { field: 'recycleRoles', from: DEFAULT_RULES.recycleRoles, to: ['GM'] },
    ]);
    expect(auditChanges(null, { reason: null, interestedPerDay: 5 })).toEqual([{ field: 'interestedPerDay', from: null, to: 5 }]);
  });

  it('covers every rule, so a new one can’t change without a line', () => {
    const leaves = (v: unknown): number => (v && typeof v === 'object' && !Array.isArray(v) ? Object.values(v).reduce<number>((n, x) => n + leaves(x), 0) : 1);
    expect(Object.keys(flatRules(resolveRules(null)))).toHaveLength(leaves(DEFAULT_RULES));
  });

  it('has words in both languages for every change and field', () => {
    const paths = [
      ...AUDIT_GROUP_KEYS.map((g) => `groups.${g}`),
      ...Object.values(AUDIT_GROUPS).flat().map((t) => `ev.${t}`),
      ...[...Object.keys(flatRules(DEFAULT_RULES)), 'name', 'email', 'phone', 'reason'].map((f) => `fields.${f}`),
    ];
    for (const dict of [dictEn, dictAr]) for (const p of paths) expect(lookup(dict.audit, p), p).toEqual(expect.any(String));
  });
});

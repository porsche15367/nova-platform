import type { PersonRef } from './api-types';
import type { OrgUnitKind, Role } from './roles';
import type { CompanyRules } from './settings';

/** What the record of admin changes knows about, grouped the way the page filters it. */
export const AUDIT_GROUPS = {
  LOGINS: ['LOGIN_CREATED', 'LOGIN_CHANGED', 'PASSWORD_RESET', 'PASSWORD_CHANGED', 'LOGIN_OFF', 'LOGIN_ON'],
  ROLES: ['ROLE_GIVEN', 'ROLE_MOVED', 'ROLE_REMOVED'],
  RULES: ['RULES_CHANGED', 'TARGET_SET', 'TARGET_REMOVED'],
  ORG: ['UNIT_ADDED', 'UNIT_RENAMED', 'UNIT_REMOVED', 'COMPANY_ADDED', 'SECTOR_ADDED'],
} as const;
export type AuditGroup = keyof typeof AUDIT_GROUPS;
export type AuditType = (typeof AUDIT_GROUPS)[AuditGroup][number];
export const AUDIT_GROUP_KEYS = Object.keys(AUDIT_GROUPS) as [AuditGroup, ...AuditGroup[]];

export type AuditValue = string | number | boolean | string[] | null;
/** One thing that changed. `field` is a path under `audit.fields` in the dictionary. */
export interface AuditChange {
  field: string;
  from: AuditValue;
  to: AuditValue;
}

/** Names are kept as they were at the time, since units can be renamed or removed later. Never holds a password. */
export interface AuditData {
  role?: Role;
  unit?: string;
  kind?: OrgUnitKind;
  /** The unit it was added under. */
  under?: string;
  fromRole?: Role;
  fromUnit?: string;
  changes?: AuditChange[];
}

export interface AuditItem {
  id: string;
  type: AuditType;
  /** Who did it. */
  actor: PersonRef;
  /** Whose login, role or target it was. Null for the org chart and the company's rules. */
  subject: PersonRef | null;
  at: string;
  data: AuditData;
}

const same = (a: AuditValue, b: AuditValue) => {
  const key = (v: AuditValue) => JSON.stringify(Array.isArray(v) ? [...v].sort() : v);
  return key(a) === key(b);
};

/** The fields of `after` that differ from `before`. The order of a list doesn't count as a change. */
export function auditChanges(before: Record<string, AuditValue> | null, after: Record<string, AuditValue>): AuditChange[] {
  return Object.entries(after)
    .map(([field, to]) => ({ field, from: before?.[field] ?? null, to }))
    .filter((c) => !same(c.from, c.to));
}

/** The company rules as flat fields, to compare two versions. */
export function flatRules(r: CompanyRules): Record<string, AuditValue> {
  const { sameTeam, sameUnit, otherUnit } = r.autoSwitch;
  return {
    clockMinutes: r.clockMinutes,
    coldCallsUseClock: r.coldCallsUseClock,
    alertRoles: r.alertRoles,
    'sameTeam.enabled': sameTeam.enabled,
    'sameTeam.afterMinutes': sameTeam.afterMinutes,
    'sameTeam.maxSalesmen': sameTeam.maxSalesmen ?? 1,
    'sameUnit.enabled': sameUnit.enabled,
    'sameUnit.afterMinutes': sameUnit.afterMinutes,
    'otherUnit.enabled': otherUnit.enabled,
    'otherUnit.afterMinutes': otherUnit.afterMinutes,
    interestedPerDay: r.targets.interestedPerDay,
    meetingsPerWeek: r.targets.meetingsPerWeek,
    recycleRoles: r.recycleRoles,
    recycleSuggestAfterDays: r.recycleSuggestAfterDays,
    reservationDays: r.reservationDays,
  };
}

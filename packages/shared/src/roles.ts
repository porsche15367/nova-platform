/** Roles a person can hold inside one company. A person can hold memberships in several companies. */
export const ROLES = [
  'GM',
  'DIRECTOR',
  'SALES_MANAGER',
  'TEAM_LEADER',
  'SALESMAN',
  'OPERATIONS',
  'FINANCE',
  'ADMIN',
  'HR',
] as const;
export type Role = (typeof ROLES)[number];

/** Group-wide role, above every company. */
export const GROUP_ROLES = ['CEO'] as const;
export type GroupRole = (typeof GROUP_ROLES)[number];

/** Roles that manage salespeople and can see lead history. Salesmen never see it. */
export const MANAGER_ROLES: readonly Role[] = ['GM', 'DIRECTOR', 'SALES_MANAGER', 'TEAM_LEADER'];

/** Roles that see every lead in the company. */
export const COMPANY_WIDE_ROLES: readonly Role[] = ['GM', 'DIRECTOR', 'OPERATIONS', 'ADMIN'];

/** The chain a lead goes down. Only these roles hold leads through their place in the org. */
export const SALES_ROLES: readonly Role[] = ['SALES_MANAGER', 'TEAM_LEADER', 'SALESMAN'];

export const ORG_UNIT_KINDS = ['COMPANY', 'DEPARTMENT', 'SALES_UNIT', 'TEAM'] as const;
export type OrgUnitKind = (typeof ORG_UNIT_KINDS)[number];

export function canSeeLeadHistory(role: Role | GroupRole): boolean {
  return role !== 'SALESMAN' && role !== 'FINANCE' && role !== 'HR';
}

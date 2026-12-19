import type { GroupRole, Role } from '@nova/shared';

/** Who is calling, inside which company. Built by the auth guard from the session. */
export interface Actor {
  userId: string;
  name: string;
  groupRole: GroupRole | null;
  sessionId: string;
  /** The company this request works in. Null only for a CEO who hasn't picked one, or a user with no memberships. */
  companyId: string | null;
  /** This user's memberships in the active company. */
  memberships: Array<{ id: string; orgUnitId: string; role: Role }>;
}

export function hasRole(a: Actor, ...roles: Array<Role | GroupRole>): boolean {
  if (a.groupRole && roles.includes(a.groupRole)) return true;
  return a.memberships.some((m) => roles.includes(m.role));
}

export function isCompanyWide(a: Actor): boolean {
  return hasRole(a, 'CEO', 'GM', 'DIRECTOR', 'OPERATIONS', 'ADMIN');
}

export function unitsWithRole(a: Actor, role: Role): string[] {
  return a.memberships.filter((m) => m.role === role).map((m) => m.orgUnitId);
}

import type { OrgUnitItem, OrgUnitKind, Role } from '@nova/shared';

/** Which kinds of unit can sit under each kind. Mirrors the API. */
export const CHILD_KINDS: Record<OrgUnitKind, OrgUnitKind[]> = {
  COMPANY: ['DEPARTMENT', 'SALES_UNIT', 'TEAM'],
  DEPARTMENT: ['DEPARTMENT', 'SALES_UNIT', 'TEAM'],
  SALES_UNIT: ['TEAM'],
  TEAM: [],
};

/** Sales-chain roles must sit in a unit of the right kind; everyone else can sit anywhere. Mirrors the API. */
export const ROLE_UNIT: Partial<Record<Role, OrgUnitKind[]>> = {
  SALESMAN: ['TEAM'],
  TEAM_LEADER: ['TEAM'],
  SALES_MANAGER: ['SALES_UNIT'],
};

export const ADMIN_ROLES: Role[] = ['GM', 'DIRECTOR', 'SALES_MANAGER', 'TEAM_LEADER', 'SALESMAN', 'OPERATIONS', 'FINANCE', 'ADMIN'];

export function unitsForRole(units: OrgUnitItem[], role: Role | ''): OrgUnitItem[] {
  const kinds = role ? ROLE_UNIT[role] : undefined;
  return kinds ? units.filter((u) => kinds.includes(u.kind)) : units;
}

/** "Sales › Omar Hassan's unit › Team 3", leaving out the company itself. */
export function unitPath(units: OrgUnitItem[], id: string): string {
  const byId = new Map(units.map((u) => [u.id, u]));
  const parts: string[] = [];
  let cur = byId.get(id);
  let guard = 0;
  while (cur && guard++ < 20) {
    if (cur.parentId) parts.unshift(cur.name);
    cur = cur.parentId ? byId.get(cur.parentId) : undefined;
  }
  return parts.length ? parts.join(' › ') : (byId.get(id)?.name ?? '');
}

/** Units in tree order with their depth, for indented lists. */
export function flattenTree(units: OrgUnitItem[]): Array<OrgUnitItem & { depth: number }> {
  const kids = new Map<string | null, OrgUnitItem[]>();
  for (const u of units) kids.set(u.parentId, [...(kids.get(u.parentId) ?? []), u]);
  const order: OrgUnitKind[] = ['COMPANY', 'DEPARTMENT', 'SALES_UNIT', 'TEAM'];
  for (const list of kids.values()) list.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || a.name.localeCompare(b.name));
  const out: Array<OrgUnitItem & { depth: number }> = [];
  const walk = (parent: string | null, depth: number) => {
    for (const u of kids.get(parent) ?? []) {
      out.push({ ...u, depth });
      walk(u.id, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}

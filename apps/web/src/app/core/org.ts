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

export const ADMIN_ROLES: Role[] = ['GM', 'DIRECTOR', 'SALES_MANAGER', 'TEAM_LEADER', 'SALESMAN', 'OPERATIONS', 'FINANCE', 'HR', 'ADMIN'];

/**
 * People-admin rank, the same as the server's: you can only give roles below your own,
 * and only change people below you. CEO > GM, Finance and HR > Admin > everyone else.
 */
export const ROLE_RANK: Record<Role, number> = {
  GM: 3,
  ADMIN: 2,
  DIRECTOR: 1,
  SALES_MANAGER: 1,
  TEAM_LEADER: 1,
  SALESMAN: 1,
  OPERATIONS: 1,
  // Whoever holds this role changes the company's books, which the GM can only read: only the CEO gives it or manages its login.
  FINANCE: 3,
  // Whoever holds this role sees everyone's salary and papers.
  HR: 3,
};
export const CEO_RANK = 4;

/** The highest rank among some roles, or the CEO's. */
export function rankOf(roles: Iterable<string>, isCeo = false): number {
  if (isCeo) return CEO_RANK;
  let best = 0;
  for (const r of roles) best = Math.max(best, ROLE_RANK[r as Role] ?? 0);
  return best;
}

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

export interface ChartPerson {
  membershipId: string;
  userId: string;
  name: string;
  role: Role;
}

export interface ChartNode {
  unit: OrgUnitItem;
  /** The person who runs this unit: GM for the company, director for a department, sales manager, team leader. */
  head: ChartPerson | null;
  people: ChartPerson[];
  children: ChartNode[];
  /** Everyone in this unit and below it. */
  total: number;
  /** True when every child is a leaf, so the chart stacks them in a column to stay narrow. */
  stack: boolean;
}

const HEAD_ORDER: Role[] = ['GM', 'DIRECTOR', 'SALES_MANAGER', 'TEAM_LEADER'];
const PERSON_ORDER: Role[] = ['GM', 'DIRECTOR', 'SALES_MANAGER', 'TEAM_LEADER', 'OPERATIONS', 'FINANCE', 'HR', 'ADMIN', 'SALESMAN'];

/** The org tree as nested nodes for the chart. Only people with an active login are shown. */
export function buildChart(
  units: OrgUnitItem[],
  people: Array<ChartPerson & { orgUnitId: string; isActive: boolean }>,
): ChartNode[] {
  const byUnit = new Map<string, ChartPerson[]>();
  for (const p of people) {
    if (!p.isActive) continue;
    byUnit.set(p.orgUnitId, [...(byUnit.get(p.orgUnitId) ?? []), { membershipId: p.membershipId, userId: p.userId, name: p.name, role: p.role }]);
  }
  const rank = (r: Role) => PERSON_ORDER.indexOf(r);
  const flat = flattenTree(units);
  const nodes = new Map<string, ChartNode>();
  for (const u of flat) {
    const list = (byUnit.get(u.id) ?? []).sort((a, b) => rank(a.role) - rank(b.role) || a.name.localeCompare(b.name));
    const head = list.find((p) => HEAD_ORDER.includes(p.role)) ?? null;
    const { depth: _depth, ...unit } = u;
    nodes.set(u.id, { unit, head, people: list, children: [], total: list.length, stack: false });
  }
  const roots: ChartNode[] = [];
  for (const u of flat) {
    const n = nodes.get(u.id)!;
    const parent = u.parentId ? nodes.get(u.parentId) : undefined;
    if (parent) parent.children.push(n);
    else roots.push(n);
  }
  const finish = (n: ChartNode): number => {
    n.total = n.people.length + n.children.reduce((s, c) => s + finish(c), 0);
    n.stack = n.children.length > 1 && n.children.every((c) => c.children.length === 0);
    return n.total;
  };
  roots.forEach(finish);
  return roots;
}

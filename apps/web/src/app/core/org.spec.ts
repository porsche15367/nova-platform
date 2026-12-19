import { describe, expect, it } from 'vitest';
import type { OrgUnitItem } from '@nova/shared';
import { buildChart, flattenTree, unitPath, unitsForRole } from './org';

const units: OrgUnitItem[] = [
  { id: 'c', parentId: null, kind: 'COMPANY', name: 'Nova' },
  { id: 's', parentId: 'c', kind: 'DEPARTMENT', name: 'Sales' },
  { id: 'u', parentId: 's', kind: 'SALES_UNIT', name: 'Omar' },
  { id: 't', parentId: 'u', kind: 'TEAM', name: 'Team 3' },
  { id: 'o', parentId: 'c', kind: 'DEPARTMENT', name: 'Operations' },
];

describe('org helpers', () => {
  it('names a unit by its path, leaving out the company', () => {
    expect(unitPath(units, 't')).toBe('Sales › Omar › Team 3');
    expect(unitPath(units, 'c')).toBe('Nova');
  });

  it('offers only units that suit the role', () => {
    expect(unitsForRole(units, 'SALESMAN').map((u) => u.id)).toEqual(['t']);
    expect(unitsForRole(units, 'SALES_MANAGER').map((u) => u.id)).toEqual(['u']);
    expect(unitsForRole(units, 'FINANCE')).toHaveLength(5);
  });

  it('lists the tree in order with depth', () => {
    expect(flattenTree(units).map((u) => `${u.depth}:${u.name}`)).toEqual(['0:Nova', '1:Operations', '1:Sales', '2:Omar', '3:Team 3']);
  });

  it('builds chart nodes with heads, totals and stacked leaf teams', () => {
    const more: OrgUnitItem[] = [...units, { id: 't2', parentId: 'u', kind: 'TEAM', name: 'Team 4' }];
    const person = (id: string, unit: string, role: 'SALESMAN' | 'TEAM_LEADER' | 'SALES_MANAGER' | 'GM', isActive = true) =>
      ({ membershipId: id, userId: id, name: id, role, orgUnitId: unit, isActive });
    const [root] = buildChart(more, [
      person('gm', 'c', 'GM'),
      person('sm', 'u', 'SALES_MANAGER'),
      person('s1', 't', 'SALESMAN'),
      person('tl', 't', 'TEAM_LEADER'),
      person('gone', 't', 'SALESMAN', false),
    ]);
    expect(root.head?.name).toBe('gm');
    expect(root.total).toBe(4);
    const unit = root.children[1].children[0];
    expect(unit.unit.name).toBe('Omar');
    expect(unit.stack).toBe(true);
    const team = unit.children[0];
    expect(team.head?.name).toBe('tl');
    expect(team.people.map((p) => p.name)).toEqual(['tl', 's1']);
    expect(root.children[0].head).toBeNull();
  });
});

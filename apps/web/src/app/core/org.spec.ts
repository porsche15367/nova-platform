import { describe, expect, it } from 'vitest';
import type { OrgUnitItem } from '@nova/shared';
import { flattenTree, unitPath, unitsForRole } from './org';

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
});

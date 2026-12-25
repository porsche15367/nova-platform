import { describe, expect, it } from 'vitest';
import { splitCsv } from './csv';
import { readUnitTable, unitTemplateCsv } from './unit-file';

describe('readUnitTable', () => {
  it('reads its own template in both languages', () => {
    for (const l of ['en', 'ar'] as const) {
      const f = readUnitTable(splitCsv(unitTemplateCsv(l).replace(/^\uFEFF/, '')))!;
      expect(f.problems).toEqual([]);
      expect(f.rows).toEqual([
        expect.objectContaining({ row: 2, code: 'A-101', propertyType: 'APARTMENT', building: 'B1', floor: 3, areaSqm: 145, rooms: 3, bathrooms: 2, finishing: 'SEMI_FINISHED', price: 6_500_000, status: 'AVAILABLE', notes: null }),
      ]);
    }
  });

  it('finds the headings under a title, and reads numbers as people type them', () => {
    const f = readUnitTable([
      ['Price list, December'],
      [],
      ['Project', 'Unit No.', 'Unit Type', 'BUA', 'Floor', 'Bedrooms', 'Unit Price', 'Finishing'],
      ['Park', '101', 'Twin house', '145.5 m²', 'Ground', 'Studio', '4.5M', 'Core & Shell'],
      ['', '', '', '', '', '', '', ''],
      ['Park', '102', 'شقة', '٩٠', '2nd', '-', '4,500,000', 'n/a'],
    ])!;
    expect(f.rows).toMatchObject([
      { row: 4, code: '101', propertyType: 'TWIN_HOUSE', areaSqm: 146, floor: 0, rooms: 0, price: 4_500_000, finishing: 'CORE_SHELL', developer: null },
      { row: 6, code: '102', propertyType: 'APARTMENT', areaSqm: 90, floor: 2, rooms: null, price: 4_500_000, finishing: null },
    ]);
  });

  it('holds back a row with a cell it cannot read', () => {
    const f = readUnitTable([['Project', 'Unit', 'Type', 'Price', 'Status', 'Floor'], ['P', '1', 'Castle', '1M', '', ''], ['P', '2', 'Villa', 'call us', '', ''], ['P', '3', 'Villa', '1M', 'maybe', ''], ['P', '4', 'Villa', '1M', '', 'top']])!;
    expect(f.rows).toEqual([]);
    expect(f.problems).toEqual([
      { row: 2, code: 'type', value: 'Castle' },
      { row: 3, code: 'number', value: 'call us' },
      { row: 4, code: 'status', value: 'maybe' },
      { row: 5, code: 'number', value: 'top' },
    ]);
  });

  it('takes a sheet without a project column to be for the open project', () => {
    const here = { project: 'Park', developer: 'Dev' };
    expect(readUnitTable([['Unit', 'Type', 'Price'], ['1', 'Villa', '1M']], here)!.rows[0]).toMatchObject({ project: 'Park', developer: 'Dev' });
    expect(readUnitTable([['Project', 'Unit', 'Price'], ['', '1', '1M']], here)!.rows[0]).toMatchObject({ project: null, developer: null });
  });

  it('says when there is no heading row', () => {
    expect(readUnitTable([['a', 'b'], ['1', '2']])).toBeNull();
  });
});

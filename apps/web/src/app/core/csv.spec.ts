import { describe, expect, it } from 'vitest';
import { parseAmount, parseCsv, parseRows } from './csv';

describe('parseCsv', () => {
  it('reads an Excel CSV with quotes, and holds back a row whose source it does not know', () => {
    const rows = parseCsv('\uFEFFname,phone,source,type,rooms,budget_from,note\r\n"Adel, Mariam",0100 482 1937,facebook,apartment,3,"4,000,000","Wants ""garden"""\r\nOmar,0111,tiktok,penthouse,,,\r\n');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toEqual({
      row: 2,
      data: expect.objectContaining({ clientName: 'Adel, Mariam', source: 'FACEBOOK', kind: 'FRESH', propertyType: 'APARTMENT', rooms: 3, budgetMin: 4000000, note: 'Wants "garden"' }),
    });
    expect(rows[1]).toEqual({ row: 3, data: { problem: 'source', value: 'tiktok' } });
  });

  it('accepts sources and lead types as the screen shows them, in English or Arabic', () => {
    const rows = parseRows([
      ['الاسم', 'الهاتف', 'المصدر', 'نوع العميل', 'النوع'],
      ['A', '01000000001', 'Facebook campaign', 'Cold calls', 'Twin house'],
      ['B', '01000000002', 'فيسبوك', 'مكالمات باردة', 'شقة'],
      ['C', '01000000003', 'Hotline', '', ''],
    ]);
    expect(rows.map((r) => r.data)).toMatchObject([
      { source: 'FACEBOOK', kind: 'COLD', propertyType: 'TWIN_HOUSE' },
      { source: 'FACEBOOK', kind: 'COLD', propertyType: 'APARTMENT' },
      { source: 'HOTLINE', kind: 'FRESH', propertyType: null },
    ]);
  });

  it('numbers rows as Excel does, counting blank rows', () => {
    const rows = parseRows([['name', 'phone'], ['A', '1'], ['', ''], ['B', '2']]);
    expect(rows.map((r) => r.row)).toEqual([2, 4]);
  });
});

describe('parseAmount', () => {
  it('reads millions, thousands, commas and decimals, and refuses what it cannot read', () => {
    expect(parseAmount('4.5M')).toBe(4_500_000);
    expect(parseAmount('750k')).toBe(750_000);
    expect(parseAmount('4,500,000.00')).toBe(4_500_000);
    expect(parseAmount('٤٫٥ مليون')).toBe(4_500_000);
    expect(parseAmount('6000000 EGP')).toBe(6_000_000);
    expect(parseAmount('')).toBeNull();
    expect(parseAmount('about four')).toBeUndefined();
  });
});

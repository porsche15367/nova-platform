import { describe, expect, it } from 'vitest';
import { parseCsv } from './csv';

describe('parseCsv', () => {
  it('reads an Excel CSV with quotes and unknown sources', () => {
    const rows = parseCsv('\uFEFFname,phone,source,type,rooms,budget_from,note\r\n"Adel, Mariam",0100 482 1937,facebook,apartment,3,"4,000,000","Wants ""garden"""\r\nOmar,0111,tiktok,penthouse,,,\r\n');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ clientName: 'Adel, Mariam', source: 'FACEBOOK', propertyType: 'APARTMENT', rooms: 3, budgetMin: 4000000, note: 'Wants "garden"' });
    expect(rows[1]).toMatchObject({ source: 'OTHER', propertyType: null, rooms: null });
  });
});

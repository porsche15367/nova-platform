import { LEAD_SOURCES, PROPERTY_TYPES, type CreateLeadInput, type LeadSource, type PropertyType } from '@nova/shared';

/** Split CSV text into rows, honouring quoted fields. */
export function splitCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') q = false;
      else field += c;
    } else if (c === '"') q = true;
    else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      if (row.some((f) => f.trim())) rows.push(row);
      row = [];
      field = '';
    } else field += c;
  }
  row.push(field);
  if (row.some((f) => f.trim())) rows.push(row);
  return rows;
}

/** Excel "Save as CSV" with a header row: name, phone, source, type, rooms, baths, project, developer, budget_from, budget_to, note. */
export function parseCsv(text: string): CreateLeadInput[] {
  const [header, ...rows] = splitCsv(text.replace(/^\uFEFF/, ''));
  if (!header) return [];
  const idx = (n: string) => header.findIndex((h) => h.trim().toLowerCase() === n);
  const get = (r: string[], n: string) => (idx(n) >= 0 ? (r[idx(n)] ?? '').trim() : '');
  const num = (s: string) => (s ? Number(s.replace(/[^\d]/g, '')) || null : null);
  return rows.map((r) => {
    const src = get(r, 'source').toUpperCase();
    const type = get(r, 'type').toUpperCase().replace(/\s+/g, '_');
    return {
      clientName: get(r, 'name'),
      phone: get(r, 'phone'),
      source: (LEAD_SOURCES.includes(src as LeadSource) ? src : 'OTHER') as LeadSource,
      propertyType: PROPERTY_TYPES.includes(type as PropertyType) ? (type as PropertyType) : null,
      rooms: num(get(r, 'rooms')),
      bathrooms: num(get(r, 'baths')),
      project: get(r, 'project') || null,
      developer: get(r, 'developer') || null,
      budgetMin: num(get(r, 'budget_from')),
      budgetMax: num(get(r, 'budget_to')),
      note: get(r, 'note') || null,
    };
  });
}

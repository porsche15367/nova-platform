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

/** Column names we accept, in English or Arabic, for each field of a lead. */
const COLUMNS: Record<string, string[]> = {
  name: ['name', 'client', 'client name', 'الاسم', 'اسم العميل'],
  phone: ['phone', 'mobile', 'phone number', 'الهاتف', 'الموبايل', 'رقم الهاتف'],
  source: ['source', 'المصدر'],
  type: ['type', 'property type', 'نوع الوحدة', 'النوع'],
  rooms: ['rooms', 'bedrooms', 'الغرف'],
  baths: ['baths', 'bathrooms', 'الحمامات'],
  project: ['project', 'المشروع'],
  developer: ['developer', 'المطور'],
  budget_from: ['budget_from', 'budget from', 'الميزانية من'],
  budget_to: ['budget_to', 'budget to', 'الميزانية إلى'],
  note: ['note', 'notes', 'ملاحظات'],
};

/** The header row of the import template. */
export const TEMPLATE_HEADER = ['name', 'phone', 'source', 'type', 'rooms', 'baths', 'project', 'developer', 'budget_from', 'budget_to', 'note'];

/** A ready-to-fill CSV (opens in Excel) with the header and one example row. */
export function templateCsv(): string {
  const example = ['Mariam Adel', '0100 482 1937', 'FACEBOOK', 'APARTMENT', '3', '2', 'Mountain View iCity', 'Mountain View', '4000000', '6000000', 'Wants a garden'];
  return '\uFEFF' + [TEMPLATE_HEADER, example].map((r) => r.join(',')).join('\r\n') + '\r\n';
}

/** Rows from a sheet (CSV or Excel) with a header row: name, phone, source, type, rooms, baths, project, developer, budget_from, budget_to, note. */
export function parseRows(table: string[][]): CreateLeadInput[] {
  const [header, ...rows] = table;
  if (!header) return [];
  const heads = header.map((h) => h.trim().toLowerCase().replace(/_/g, ' '));
  const idx = (n: string) => heads.findIndex((h) => COLUMNS[n].some((c) => c.replace(/_/g, ' ') === h));
  const get = (r: string[], n: string) => (idx(n) >= 0 ? (r[idx(n)] ?? '').trim() : '');
  const num = (s: string) => (s ? Number(s.replace(/[^\d]/g, '')) || null : null);
  return rows
    .filter((r) => r.some((c) => c.trim()))
    .map((r) => {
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

/** Excel "Save as CSV" text. */
export function parseCsv(text: string): CreateLeadInput[] {
  return parseRows(splitCsv(text.replace(/^\uFEFF/, '')));
}

/** A CSV or Excel (.xlsx) file of leads. The Excel reader loads only when an Excel file is picked. */
export async function readLeadFile(file: File): Promise<CreateLeadInput[]> {
  if (/\.xlsx$/i.test(file.name)) {
    const { readSheet } = await import('read-excel-file/browser');
    const sheet = await readSheet(file);
    return parseRows(sheet.map((row) => row.map((c) => (c === null || c === undefined ? '' : c instanceof Date ? c.toISOString() : String(c)))));
  }
  return parseCsv(await file.text());
}

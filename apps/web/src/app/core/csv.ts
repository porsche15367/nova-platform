import { LEAD_KINDS, LEAD_SOURCES, PROPERTY_TYPES, type CreateLeadInput, type LeadKind, type LeadSource, type PropertyType } from '@nova/shared';
import { ar, en } from './dict';
import { part } from './new-version';

/** Split CSV text into rows, honouring quoted fields. Blank lines stay as empty rows, so row numbers match the sheet. */
export function splitCsv(text: string, comma = ','): string[][] {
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
    else if (c === comma) {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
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
  campaign: ['campaign', 'campaign name', 'الحملة', 'اسم الحملة'],
  source: ['source', 'المصدر'],
  referred_by: ['referred_by', 'referred by', 'referrer', 'رشحه', 'مرشح من', 'المرشح'],
  type: ['type', 'property type', 'نوع الوحدة', 'النوع'],
  kind: ['kind', 'lead type', 'lead kind', 'fresh or cold', 'نوع العميل', 'نوع الليد'],
  rooms: ['rooms', 'bedrooms', 'الغرف'],
  baths: ['baths', 'bathrooms', 'الحمامات'],
  project: ['project', 'المشروع'],
  developer: ['developer', 'المطور'],
  budget_from: ['budget_from', 'budget from', 'الميزانية من'],
  budget_to: ['budget_to', 'budget to', 'الميزانية إلى'],
  note: ['note', 'notes', 'ملاحظات'],
};

/** One CSV field, quoted when it holds a comma, a quote or a line break. */
export const cell = (v: string) => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

/** The header row of the import template. */
export const TEMPLATE_HEADER = ['name', 'phone', 'campaign', 'source', 'referred_by', 'kind', 'type', 'rooms', 'baths', 'project', 'developer', 'budget_from', 'budget_to', 'note'];

/** A ready-to-fill CSV (opens in Excel) with the header and one example row. */
export function templateCsv(campaign = 'Campaign name'): string {
  const example = ['Mariam Adel', '0100 482 1937', campaign, '', '', 'Fresh', 'Apartment', '3', '2', 'Mountain View iCity', 'Mountain View', '4M', '6.5M', 'Wants a garden'];
  return '\uFEFF' + [TEMPLATE_HEADER, example].map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
}

/** A cell the import couldn't read. The whole row is held back and reported, rather than saved with a wrong value. */
export type ImportProblem = { problem: 'source' | 'kind' | 'budget'; value: string };
/** One data row of the sheet, numbered as Excel shows it (the header is row 1). */
export type ImportRow = { row: number; data: CreateLeadInput | ImportProblem };

/** Lowercase, plain Arabic letters, no spaces or punctuation, so "Facebook campaign", "facebook-campaign" and "حمله فيسبوك" compare equal. */
export function key(s: string): string {
  return s
    .toLowerCase()
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[\s_\-.,/()]+/g, '');
}

export function lookup<T extends string>(codes: readonly T[], labels: (c: T) => string[], extra: Record<string, T> = {}) {
  const map = new Map<string, T>();
  for (const c of codes) for (const l of [c, ...labels(c)]) map.set(key(l), c);
  for (const [l, c] of Object.entries(extra)) map.set(key(l), c);
  return (v: string): T | undefined => map.get(key(v));
}

const SOURCE = lookup<LeadSource>(LEAD_SOURCES, (c) => [en.sources[c], ar.sources[c]], {
  facebook: 'FACEBOOK', fb: 'FACEBOOK', فيسبوك: 'FACEBOOK', فيس: 'FACEBOOK', فيس_بوك: 'FACEBOOK',
  instagram: 'INSTAGRAM', insta: 'INSTAGRAM', انستجرام: 'INSTAGRAM', انستا: 'INSTAGRAM',
  website: 'WEBSITE', web: 'WEBSITE', الموقع: 'WEBSITE', موقع: 'WEBSITE',
  hotline: 'HOTLINE', phone: 'HOTLINE', 'call': 'HOTLINE', الخط_الساخن: 'HOTLINE',
  referral: 'REFERRAL', ترشيح: 'REFERRAL', event: 'EVENT', exhibition: 'EVENT', معرض: 'EVENT', other: 'OTHER', اخرى: 'OTHER', اخري: 'OTHER',
});
const KIND = lookup<LeadKind>(LEAD_KINDS, (c) => (c === 'FRESH' ? [en.leads.fresh, ar.leads.fresh] : [en.leads.cold, ar.leads.cold]), {
  fresh: 'FRESH', 'fresh lead': 'FRESH', new: 'FRESH', جديد: 'FRESH', عميل_جديد: 'FRESH',
  cold: 'COLD', 'cold call': 'COLD', بارد: 'COLD', مكالمه_بارده: 'COLD',
});
const TYPE = lookup<PropertyType>(PROPERTY_TYPES, (c) => [en.types[c], ar.types[c]]);

const MULTIPLIER: Record<string, number> = {
  '': 1, k: 1e3, thousand: 1e3, الف: 1e3, ك: 1e3, m: 1e6, mn: 1e6, million: 1e6, مليون: 1e6, م: 1e6,
};

/** Reads an amount as people type it: 4500000, 4,500,000.00, 4.5M, 750K, ٤٫٥ مليون. undefined if it can't be read. */
export function parseAmount(raw: string): number | null | undefined {
  let s = raw.trim();
  if (!s) return null;
  s = s.replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/٫/g, '.').replace(/[,،\s]/g, '');
  s = s.toLowerCase().replace(/^(egp|le)|(egp|le|جنيه|ج\.?م\.?)$/g, '').replace(/[أإآ]/g, 'ا');
  const m = /^(\d+(?:\.\d+)?)([a-z\u0600-\u06ff]*)$/.exec(s);
  if (!m || !(m[2] in MULTIPLIER)) return undefined;
  const n = Math.round(Number(m[1]) * MULTIPLIER[m[2]]);
  return n > 0 ? n : null;
}

function count(raw: string): number | null {
  const n = Math.round(Number(raw.replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))));
  return raw.trim() && Number.isFinite(n) && n > 0 ? n : null;
}

/** Rows from a sheet (CSV or Excel) with a header row: name, phone, campaign, source, referred_by, kind, type, rooms, baths, project, developer, budget_from, budget_to, note. */
export function parseRows(table: string[][]): ImportRow[] {
  const blank = (r: string[]) => !r.some((c) => String(c ?? '').trim());
  const h = table.findIndex((r) => !blank(r));
  if (h < 0) return [];
  const heads = table[h].map((x) => x.trim().toLowerCase().replace(/_/g, ' '));
  const idx = (n: string) => heads.findIndex((x) => COLUMNS[n].some((c) => c.replace(/_/g, ' ') === x));
  const get = (r: string[], n: string) => (idx(n) >= 0 ? String(r[idx(n)] ?? '').trim() : '');
  const out: ImportRow[] = [];
  table.forEach((r, i) => {
    if (i <= h || blank(r)) return;
    const row = i + 1;
    // A lead takes its source from its campaign, so the source cell only counts for a row without one.
    const campaign = get(r, 'campaign') || undefined;
    const srcText = campaign ? '' : get(r, 'source');
    const source = campaign ? undefined : srcText ? SOURCE(srcText) : 'OTHER';
    if (!source && !campaign) {
      out.push({ row, data: { problem: 'source', value: srcText } });
      return;
    }
    const kindText = get(r, 'kind');
    const kind = kindText ? KIND(kindText) : 'FRESH';
    if (!kind) {
      out.push({ row, data: { problem: 'kind', value: kindText } });
      return;
    }
    const budgetMin = parseAmount(get(r, 'budget_from'));
    if (budgetMin === undefined) {
      out.push({ row, data: { problem: 'budget', value: get(r, 'budget_from') } });
      return;
    }
    const budgetMax = parseAmount(get(r, 'budget_to'));
    if (budgetMax === undefined) {
      out.push({ row, data: { problem: 'budget', value: get(r, 'budget_to') } });
      return;
    }
    const typeText = get(r, 'type');
    out.push({
      row,
      data: {
        clientName: get(r, 'name'),
        phone: get(r, 'phone'),
        campaign,
        source,
        kind,
        referredBy: get(r, 'referred_by') || null,
        propertyType: typeText ? (TYPE(typeText) ?? null) : null,
        rooms: count(get(r, 'rooms')),
        bathrooms: count(get(r, 'baths')),
        project: get(r, 'project') || null,
        developer: get(r, 'developer') || null,
        budgetMin,
        budgetMax,
        note: get(r, 'note') || null,
      },
    });
  });
  return out;
}

/** Excel "Save as CSV" text. */
export function parseCsv(text: string): ImportRow[] {
  return parseRows(splitCsv(text.replace(/^\uFEFF/, '')));
}

/** A CSV or Excel (.xlsx) file of leads. The Excel reader loads only when an Excel file is picked. */
export async function readLeadFile(file: File): Promise<ImportRow[]> {
  if (/\.xlsx$/i.test(file.name)) {
    const { readSheet } = await part(() => import('read-excel-file/browser'));
    const sheet = await readSheet(file);
    return parseRows(sheet.map((row) => row.map((c) => (c === null || c === undefined ? '' : c instanceof Date ? c.toISOString() : String(c)))));
  }
  return parseCsv(await file.text());
}

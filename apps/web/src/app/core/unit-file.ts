import { FINISHINGS, PROPERTY_STATUSES, PROPERTY_TYPES, type Finishing, type PropertyStatus, type PropertyType, type UnitImportProblem, type UnitImportRow } from '@nova/shared';
import { key, lookup, parseAmount, splitCsv } from './csv';
import { ar, en } from './dict';
import { part } from './new-version';

/** The headings we accept for each column, in English and Arabic. The first is what the template uses. */
const HEADS = {
  en: {
    developer: ['Developer', 'Developer name'],
    project: ['Project', 'Project name', 'Compound'],
    code: ['Unit code', 'Unit', 'Code', 'Unit no', 'Unit number', 'Unit ID'],
    type: ['Type', 'Unit type', 'Property type'],
    building: ['Building', 'Building no', 'Block'],
    floor: ['Floor', 'Floor no', 'Level'],
    area: ['Area (m²)', 'Area', 'BUA', 'Area sqm', 'Area m2', 'Built up area', 'Size'],
    rooms: ['Rooms', 'Bedrooms', 'Beds', 'No of bedrooms'],
    baths: ['Bathrooms', 'Baths', 'No of bathrooms'],
    finishing: ['Finishing', 'Finish'],
    price: ['Price (EGP)', 'Price', 'Unit price', 'Total price'],
    status: ['Status', 'Availability'],
    notes: ['Notes', 'Note', 'Remarks'],
  },
  ar: {
    developer: ['المطور', 'اسم المطور', 'الشركة المطورة'],
    project: ['المشروع', 'اسم المشروع', 'الكمبوند'],
    code: ['كود الوحدة', 'الوحدة', 'رقم الوحدة', 'الكود'],
    type: ['النوع', 'نوع الوحدة'],
    building: ['المبنى', 'رقم المبنى', 'العمارة'],
    floor: ['الدور', 'الطابق'],
    area: ['المساحة (م²)', 'المساحة', 'مساحة الوحدة'],
    rooms: ['الغرف', 'عدد الغرف', 'غرف النوم'],
    baths: ['الحمامات', 'عدد الحمامات'],
    finishing: ['التشطيب', 'نوع التشطيب'],
    price: ['السعر (ج.م)', 'السعر', 'سعر الوحدة', 'السعر الإجمالي'],
    status: ['الحالة'],
    notes: ['ملاحظات'],
  },
} as const;
type Col = keyof (typeof HEADS)['en'];
const COLS = Object.keys(HEADS.en) as Col[];

const TYPE = lookup<PropertyType>(PROPERTY_TYPES, (c) => [en.types[c], ar.types[c]], {
  apt: 'APARTMENT', flat: 'APARTMENT', studio: 'APARTMENT', penthouse: 'APARTMENT', استوديو: 'APARTMENT', 'standalone villa': 'VILLA', standalone: 'VILLA', فيللا: 'VILLA',
  shop: 'RETAIL', store: 'RETAIL', محل: 'RETAIL', administrative: 'OFFICE', اداري: 'OFFICE', medical: 'CLINIC', طبي: 'CLINIC',
});
const FINISHING = lookup<Finishing>(FINISHINGS, (c) => [en.finishing[c], ar.finishing[c]], {
  'core & shell': 'CORE_SHELL', semi: 'SEMI_FINISHED', finished: 'FULLY_FINISHED', full: 'FULLY_FINISHED', 'full finishing': 'FULLY_FINISHED', متشطب: 'FULLY_FINISHED', مفروش: 'FURNISHED',
});
const STATUS = lookup<PropertyStatus>(PROPERTY_STATUSES, (c) => [en.propStatus[c], ar.propStatus[c]], { متاح: 'AVAILABLE', محجوز: 'RESERVED', مباع: 'SOLD' });

/** A ready-to-fill CSV (opens in Excel) in the reader's language: the headings and one example. */
export function unitTemplateCsv(locale: 'en' | 'ar'): string {
  const d = locale === 'ar' ? ar : en;
  const example = locale === 'ar' ? ['ماونتن فيو', 'آي سيتي'] : ['Mountain View', 'iCity'];
  const row = [...example, 'A-101', d.types.APARTMENT, 'B1', '3', '145', '3', '2', d.finishing.SEMI_FINISHED, '6500000', d.propStatus.AVAILABLE, ''];
  return '\uFEFF' + [COLS.map((c) => HEADS[locale][c][0]), row].map((r) => r.join(',')).join('\r\n') + '\r\n';
}

const NAMES = Object.fromEntries(COLS.map((c) => [c, new Set([...HEADS.en[c], ...HEADS.ar[c]].map(key))])) as Record<Col, Set<string>>;

function columns(row: string[]): Partial<Record<Col, number>> | null {
  const at: Partial<Record<Col, number>> = {};
  row.forEach((cell, i) => {
    const k = key(cell);
    const col = COLS.find((c) => at[c] === undefined && NAMES[c].has(k));
    if (col) at[col] = i;
  });
  // A heading row names the unit and at least two more columns, so a title above the table isn't taken for one.
  return at.code !== undefined && Object.keys(at).length >= 3 ? at : null;
}

const digits = (s: string) => s.replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/٫/g, '.');
const GROUND = new Set(['ground', 'groundfloor', 'g', 'gf', 'ارضي', 'الارضي', 'الدورالارضي']);

/** A whole number as people type it: 145, 145.5 m², ٣, 2nd, Ground. null when empty, undefined when it can't be read. */
function whole(raw: string, col: Col): number | null | undefined {
  const k = key(raw);
  if (!k) return null;
  if (col === 'floor' && GROUND.has(k)) return 0;
  if (col === 'rooms' && (k === 'studio' || k === 'استوديو')) return 0;
  const s = digits(raw).toLowerCase().replace(/[,،٬\s]/g, '').replace(/(?:sqm|m2|m²|م²|م2|م|m|st|nd|rd|th)$/, '');
  return /^-?\d+(\.\d+)?$/.test(s) ? Math.round(Number(s)) : undefined;
}

export interface UnitFile {
  rows: UnitImportRow[];
  problems: UnitImportProblem[];
  /** The sheet that was read, when the workbook has more than one. */
  sheet?: string;
}

/** Units from a table with a heading row, wherever that row is. here fills in for a sheet with no project column. Null when there is no heading row. */
export function readUnitTable(table: string[][], here?: { project: string; developer: string } | null): UnitFile | null {
  const h = table.findIndex((r, i) => i < 40 && columns(r));
  if (h < 0) return null;
  const at = columns(table[h])!;
  const rows: UnitImportRow[] = [];
  const problems: UnitImportProblem[] = [];
  table.forEach((r, i) => {
    // "-" and "n/a" are how people write an empty cell.
    const get = (c: Col) => {
      const v = at[c] === undefined ? '' : (r[at[c]!] ?? '').trim();
      return /^([-–—]|n\/?a)$/i.test(v) ? '' : v;
    };
    if (i <= h || !COLS.some(get)) return;
    const row = i + 1;
    let bad: UnitImportProblem | null = null;
    const read = <T,>(c: Col, code: UnitImportProblem['code'], f: (v: string) => T | null | undefined): T | null => {
      const v = get(c);
      const out = v ? f(v) : null;
      if (out === undefined) bad ??= { row, code, value: v.slice(0, 60) };
      return out ?? null;
    };
    const unit: UnitImportRow = {
      row,
      developer: get('developer') || (at.project === undefined && at.developer === undefined ? here?.developer : null) || null,
      project: get('project') || (at.project === undefined ? here?.project : null) || null,
      code: get('code') || null,
      propertyType: read('type', 'type', TYPE),
      building: get('building') || null,
      floor: read('floor', 'number', (v) => whole(v, 'floor')),
      areaSqm: read('area', 'number', (v) => whole(v, 'area')),
      rooms: read('rooms', 'number', (v) => whole(v, 'rooms')),
      bathrooms: read('baths', 'number', (v) => whole(v, 'baths')),
      finishing: read('finishing', 'finishing', FINISHING),
      price: read('price', 'number', parseAmount),
      status: read('status', 'status', STATUS),
      notes: get('notes') || null,
    };
    // The whole row is held back and reported, rather than saved with a cell missing.
    if (bad) problems.push(bad);
    else rows.push(unit);
  });
  return { rows, problems };
}

const text = (c: unknown) => (c === null || c === undefined ? '' : c instanceof Date ? c.toISOString().slice(0, 10) : String(c));

/** A CSV or Excel (.xlsx) price list. In a workbook, the first sheet with unit headings is read. */
export async function readUnitFile(file: File, here?: { project: string; developer: string } | null): Promise<UnitFile | null> {
  if (!/\.xlsx$/i.test(file.name)) {
    const t = (await file.text()).replace(/^\uFEFF/, '');
    const first = t.slice(0, t.search(/[\r\n]|$/));
    return readUnitTable(splitCsv(t, first.includes('\t') ? '\t' : first.split(';').length > first.split(',').length ? ';' : ','), here);
  }
  const { default: readExcel } = await part(() => import('read-excel-file/browser'));
  const sheets = await readExcel(file);
  for (const s of sheets) {
    const found = readUnitTable(s.data.map((r) => r.map(text)), here);
    if (found) return sheets.length > 1 ? { ...found, sheet: s.sheet } : found;
  }
  return null;
}

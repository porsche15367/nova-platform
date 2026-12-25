import { parseEgp, westernDigits, type BankRow } from '@nova/shared';
import { key, splitCsv } from './csv';
import { part } from './new-version';

/** Heading words banks use, in English and Arabic. The first list that fits a heading wins. */
const HEADS = {
  date: ['transactiondate', 'postingdate', 'bookingdate', 'date', 'التاريخ', 'تاريخ'],
  out: ['debit', 'withdraw', 'paidout', 'moneyout', 'مدين', 'سحب', 'مسحوبات', 'منصرف'],
  in: ['credit', 'deposit', 'paidin', 'moneyin', 'دائن', 'ايداع', 'وارد'],
  amount: ['amount', 'المبلغ', 'مبلغ', 'القيمه'],
  text: ['description', 'details', 'narrative', 'narration', 'particulars', 'transaction', 'البيان', 'بيان', 'الوصف', 'التفاصيل', 'reference', 'المرجع'],
} as const;
type Col = keyof typeof HEADS;

const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };

function columns(row: string[]): Partial<Record<Col, number>> | null {
  const heads = row.map((c) => key(c));
  const at: Partial<Record<Col, number>> = {};
  for (const col of Object.keys(HEADS) as Col[]) {
    for (const word of HEADS[col]) {
      const i = heads.findIndex((h, n) => h.includes(key(word)) && !Object.values(at).includes(n));
      if (i >= 0) {
        at[col] = i;
        break;
      }
    }
  }
  return at.date !== undefined && at.text !== undefined && (at.amount !== undefined || (at.out !== undefined && at.in !== undefined)) ? at : null;
}

/** An amount as banks print it: 1,250.50, (1,250.50), 1,250.50-, EGP -1250.5. Null when empty or unreadable. */
function money(raw: string): number | null {
  const s = westernDigits(raw).replace(/egp|le|ج\.?م\.?|\s/gi, '');
  const minus = /^\(.*\)$|^[-−]|[-−]$|dr$/i.test(s);
  const n = parseEgp(s.replace(/[()\-−+]|dr$|cr$/gi, ''));
  return n === null ? null : minus ? -n : n;
}

/** Day first, as in Egypt, unless a date in the file can only be month first. */
function days(cells: string[]): Array<string | null> {
  const parts = cells.map((c) => westernDigits(c).trim());
  const slashed = parts.map((c) => /^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{2,4})/.exec(c));
  const monthFirst = slashed.some((m) => m && Number(m[2]) > 12) && !slashed.some((m) => m && Number(m[1]) > 12);
  return parts.map((c, i) => {
    let y: number, m: number, d: number;
    const iso = /^(\d{4})[/.\-](\d{1,2})[/.\-](\d{1,2})/.exec(c);
    const named = /^(\d{1,2})[\s\-/]*([a-z]{3})[a-z]*[\s\-/,]*(\d{2,4})/i.exec(c);
    if (iso) [y, m, d] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
    else if (slashed[i]) [y, m, d] = [Number(slashed[i]![3]), Number(slashed[i]![monthFirst ? 1 : 2]), Number(slashed[i]![monthFirst ? 2 : 1])];
    else if (named) [y, m, d] = [Number(named[3]), MONTHS[named[2].toLowerCase()] ?? 0, Number(named[1])];
    else return null;
    if (y < 100) y += 2000;
    const t = new Date(Date.UTC(y, m - 1, d));
    return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? t.toISOString().slice(0, 10) : null;
  });
}

export interface BankFile {
  rows: BankRow[];
  /** Rows with an amount but no readable date, or the other way round. */
  unread: number;
}

/** The lines of a bank statement from a table with a heading row, wherever that row is. Null when there is none. */
export function readBankTable(table: string[][]): BankFile | null {
  let at: Partial<Record<Col, number>> | null = null;
  const h = table.findIndex((r, i) => i < 40 && (at = columns(r)));
  const cols = at as Partial<Record<Col, number>> | null;
  if (h < 0 || !cols) return null;
  const body = table.slice(h + 1);
  const cell = (r: string[], c: Col) => (cols[c] === undefined ? '' : (r[cols[c]!] ?? '').trim());
  const dates = days(body.map((r) => cell(r, 'date')));
  const rows: BankRow[] = [];
  let unread = 0;
  body.forEach((r, i) => {
    // Money out of the account is the bank's "debit" column, whatever sign it is printed with.
    const split = cols.out !== undefined && cols.in !== undefined;
    const raw = split ? [cell(r, 'in'), cell(r, 'out')] : [cell(r, 'amount')];
    const amount = split ? Math.abs(money(raw[0]) ?? 0) - Math.abs(money(raw[1]) ?? 0) : (money(raw[0]) ?? 0);
    const date = dates[i];
    if (date && amount) rows.push({ date, amount, description: cell(r, 'text').replace(/\s+/g, ' ').slice(0, 300) });
    else if (cell(r, 'date') && raw.some((x) => x && money(x) !== 0)) unread++;
  });
  return { rows, unread };
}

/** Pasted from Excel (tabs), or the text of a CSV file. */
export function readBankText(text: string): BankFile | null {
  const t = text.replace(/^\uFEFF/, '');
  return readBankTable(splitCsv(t, t.includes('\t') ? '\t' : (t.match(/;/g)?.length ?? 0) > (t.match(/,/g)?.length ?? 0) ? ';' : ','));
}

export async function readBankFile(file: File): Promise<BankFile | null> {
  if (!/\.xlsx$/i.test(file.name)) return readBankText(await file.text());
  const { readSheet } = await part(() => import('read-excel-file/browser'));
  const sheet = await readSheet(file);
  return readBankTable(sheet.map((r) => r.map((c) => (c === null || c === undefined ? '' : c instanceof Date ? c.toISOString() : typeof c === 'number' ? String(Math.round(c * 100) / 100) : String(c)))));
}

import { ar, en } from './dict';
import type { Words } from './alert-text';
import { fmtMonth } from './format';

/** The memo and payee that Nova itself writes when salaries are approved. Kept in English, like every text the server saves. */
export const SALARIES_PAYEE = 'Employees';
export const salariesMemo = (month: string) => `Salaries of ${fmtMonth(month, 'en')}`;

const MONTHS = Array.from({ length: 12 }, (_, m) => new Intl.DateTimeFormat('en-GB', { month: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2026, m, 1))));
/** The advance memo is saved in the language of the accountant who prepared the payment. */
const ADVANCE = [en, ar].map((d) => d.hr.payroll.memo.split('{name}'));

/** A saved memo or payee in the reader's language when Nova wrote it. What a person typed is returned as it is. */
export function savedText(i: Words, s: string): string {
  if (s === SALARIES_PAYEE) return i.t('fin.byNova.employees');
  const salaries = /^Salaries of ([A-Z][a-z]+) (\d{4})$/.exec(s);
  const month = salaries ? MONTHS.indexOf(salaries[1]!) + 1 : 0;
  if (month) return i.t('fin.byNova.salaries', { month: fmtMonth(`${salaries![2]}-${String(month).padStart(2, '0')}`, i.locale) });
  for (const [before, after] of ADVANCE) if (s.startsWith(before!) && s.endsWith(after!) && s.length > before!.length + after!.length) return i.t('hr.payroll.memo', { name: s.slice(before!.length, s.length - after!.length) });
  // The entry of a payment is saved as "payee: what for".
  const cut = s.indexOf(': ');
  return cut > 0 ? `${savedText(i, s.slice(0, cut))}: ${savedText(i, s.slice(cut + 2))}` : s;
}

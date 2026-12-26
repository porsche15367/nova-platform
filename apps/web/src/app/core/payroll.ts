import { advanceStatus as statusOf, type AdvanceItem, type PayrollMonthItem, type Payslip } from '@nova/shared';
import type { I18n } from './i18n';
import { cell } from './csv';
import { TONE_CHIP } from './hr';

export { payLineCount as lineCount, payLineNote as lineNote } from '@nova/shared';

export function payrollStatus(i: I18n, m: Pick<PayrollMonthItem, 'status' | 'paid'>): { text: string; chip: string } {
  const key = m.paid ? 'PAID' : (m.status ?? 'NONE');
  return { text: i.t(`hr.payroll.status.${key}`), chip: TONE_CHIP[key === 'PAID' || key === 'APPROVED' ? 'good' : key === 'PENDING' ? 'wait' : 'plain'] };
}

export function advanceStatus(i: I18n, a: AdvanceItem): { text: string; chip: string } {
  const { text, tone } = statusOf(i, a);
  return { text, chip: TONE_CHIP[tone] };
}

/** The bank's list of transfers: who, where, and how much. A formula in a name is never run by Excel. */
export function bankCsv(rows: Payslip[], memo: string): string {
  const safe = (v: string) => (/^[=+\-@\t]/.test(v) ? `'${v}` : v);
  // Excel turns a long number into 1.2E+15, so it is written as text.
  const account = (v: string) => (/^\d{12,}$/.test(v) ? `="${v}"` : safe(v));
  const lines = rows.filter((r) => r.method === 'BANK' && r.net).map((r) => [String(r.number), safe(r.name), safe(r.bankName ?? ''), account(r.bankAccount ?? ''), (r.net / 100).toFixed(2), memo]);
  return '\uFEFF' + [['No.', 'Name', 'Bank', 'Account', 'Amount EGP', 'For'], ...lines].map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
}

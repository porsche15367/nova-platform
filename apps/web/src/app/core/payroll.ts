import { fmtMonth, type AdvanceItem, type PayLine, type PayrollMonthItem, type Payslip } from '@nova/shared';
import type { I18n } from './i18n';
import { cell } from './csv';

const GOOD = 'bg-positive-soft! text-positive!';
const WAITS = 'bg-clock-soft! text-clock-ink!';
const BAD = 'bg-urgent-soft! text-urgent!';

export function lineNote(i: I18n, l: PayLine): string {
  return l.kind === 'CORRECTION' && l.note ? i.t('hr.payroll.forMonth', { month: fmtMonth(l.note, i.locale) }) : (l.note ?? '');
}
export function lineCount(i: I18n, l: PayLine): string {
  return l.count ? i.t(l.kind === 'LATE' ? 'hr.payroll.minutes' : 'hr.payroll.days1', { n: l.count }) : '';
}

export function payrollStatus(i: I18n, m: Pick<PayrollMonthItem, 'status' | 'paid'>): { text: string; chip: string } {
  const key = m.paid ? 'PAID' : (m.status ?? 'NONE');
  return { text: i.t(`hr.payroll.status.${key}`), chip: key === 'PAID' || key === 'APPROVED' ? GOOD : key === 'PENDING' ? WAITS : '' };
}

export function advanceStatus(i: I18n, a: AdvanceItem): { text: string; chip: string } {
  const p = a.payment?.status;
  const key = a.status !== 'AGREED' ? a.status : !p ? 'AGREED' : p === 'PAID' ? (a.left ? 'PAID' : 'DONE') : p === 'APPROVED' ? 'TOPAY' : 'APPROVAL';
  return { text: i.t(`hr.payroll.adv.${key}`), chip: key === 'REJECTED' ? BAD : key === 'CANCELLED' || key === 'DONE' ? '' : key === 'PAID' || key === 'TOPAY' ? GOOD : WAITS };
}

/** The bank's list of transfers: who, where, and how much. A formula in a name is never run by Excel. */
export function bankCsv(rows: Payslip[], memo: string): string {
  const safe = (v: string) => (/^[=+\-@\t]/.test(v) ? `'${v}` : v);
  // Excel turns a long number into 1.2E+15, so it is written as text.
  const account = (v: string) => (/^\d{12,}$/.test(v) ? `="${v}"` : safe(v));
  const lines = rows.filter((r) => r.method === 'BANK' && r.net).map((r) => [String(r.number), safe(r.name), safe(r.bankName ?? ''), account(r.bankAccount ?? ''), (r.net / 100).toFixed(2), memo]);
  return '\uFEFF' + [['No.', 'Name', 'Bank', 'Account', 'Amount EGP', 'For'], ...lines].map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
}

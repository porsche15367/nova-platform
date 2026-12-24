import type { IconName } from '../ui/icons';

export interface FinancePageLink {
  href: string;
  label: string;
  badge?: 'collect' | 'commissions' | 'payments' | 'staff' | 'cheques';
  /** Shown only when the active company also runs this module. */
  module?: 'brokerage';
}
export interface FinanceGroup {
  key: 'in' | 'out' | 'bank' | 'books';
  icon: IconName;
  pages: FinancePageLink[];
}

export const FINANCE_HOME = '/accounting/home';
const tab = (t: string, more: Partial<FinancePageLink> = {}): FinancePageLink => ({ href: `/accounting/${t}`, label: `fin.tabs.${t}`, ...more });

/** The Finance section of the side menu. */
export const FINANCE_NAV: FinanceGroup[] = [
  { key: 'in', icon: 'money-in', pages: [{ href: '/to-collect', label: 'nav.collect', badge: 'collect' }, tab('commissions', { module: 'brokerage', badge: 'commissions' })] },
  { key: 'out', icon: 'money-out', pages: [tab('payments', { badge: 'payments' }), tab('suppliers'), tab('staff-cash', { badge: 'staff' })] },
  { key: 'bank', icon: 'bank', pages: [tab('cheques', { badge: 'cheques' }), tab('bank')] },
  { key: 'books', icon: 'book', pages: ['summary', 'reports', 'taxes', 'entries', 'tree', 'balance', 'months', 'history'].map((t) => tab(t)) },
];

export const under = (url: string, href: string) => {
  const path = url.split(/[?#]/)[0];
  return path === href || path.startsWith(`${href}/`);
};
/** The name of the finance page an address belongs to, or null when it isn't one. */
export function financeTitle(url: string): string | null {
  if (under(url, FINANCE_HOME)) return 'nav.finHome';
  const page = FINANCE_NAV.flatMap((g) => g.pages).find((p) => under(url, p.href));
  return page?.label ?? (under(url, '/accounting') ? 'nav.finance' : null);
}

import { invoiceKey, invoiceLike, supplierKey } from './finance';
import { describe, expect, it } from 'vitest';
import { addMonths, balanceSheet, fmtEgp, monthEnd, naturalBalance, nextDue, parseEgp, profitLoss, STARTER_TREE, type TrialBalance } from './index';

describe('amounts in piasters', () => {
  it('reads what people type, exactly', () => {
    expect(parseEgp('1,250.5')).toBe(125050);
    expect(parseEgp('0.29')).toBe(29);
    expect(parseEgp('١٬٢٥٠٫٧٥')).toBe(125075);
    expect(parseEgp('1.')).toBe(100);
  });
  it('refuses anything else', () => {
    for (const s of ['', '-5', '1.234', 'abc', '1e5', '.5', '100000000001']) expect(parseEgp(s), s).toBeNull();
  });
  it('shows every piaster', () => {
    expect(fmtEgp(125050)).toBe('1,250.50');
    expect(fmtEgp(-5)).toBe('-0.05');
    expect(fmtEgp(0)).toBe('0.00');
  });
  it('shows a credit balance as positive on the credit side', () => {
    expect(naturalBalance('REVENUE', -500)).toBe(500);
    expect(naturalBalance('ASSET', -500)).toBe(-500);
    expect(Object.is(naturalBalance('EQUITY', 0), 0)).toBe(true);
  });
});

describe('months', () => {
  it('moves across years and knows the last day', () => {
    expect(addMonths('2026-12', 1)).toBe('2027-01');
    expect(addMonths('2027-01', -1)).toBe('2026-12');
    expect(monthEnd('2028-02')).toBe('2028-02-29');
  });
});

describe('regular payments', () => {
  it('keep their day of the month', () => {
    expect(nextDue('2027-01-31', 1, 31)).toBe('2027-02-28');
    expect(nextDue('2027-02-28', 1, 31)).toBe('2027-03-31');
    expect(nextDue('2027-11-05', 3, 5)).toBe('2028-02-05');
  });
});

describe('the starter tree', () => {
  it('has unique codes, and every account but the roots sits under another', () => {
    const codes = STARTER_TREE.map((a) => a.code);
    expect(new Set(codes).size).toBe(codes.length);
    for (const c of codes) if (c.length > 1) expect(codes.some((p) => p !== c && c.startsWith(p)), c).toBe(true);
  });
});

describe('supplier invoices', () => {
  it('reads one number however it is typed', () => {
    for (const t of ['INV 145', 'inv145', 'INV-145', ' INV ١٤٥ ', 'Inv. #145']) expect(invoiceKey(t)).toBe('INV145');
    expect(invoiceKey('145 / 2027')).toBe('145/2027');
    expect(invoiceKey('145/2027')).not.toBe(invoiceKey('1452027'));
    expect(invoiceKey(' - ')).toBe('');
  });
  it('sees which numbers look alike', () => {
    for (const t of ['0145', '145', 'INV 145']) expect(invoiceLike(invoiceKey(t))).toBe('145');
    expect(invoiceLike(invoiceKey('145/2027'))).not.toBe('145');
    expect(invoiceLike('ABC')).toBe('ABC');
  });
  it('knows a supplier by name', () => {
    expect(supplierKey('City  Tower Co.')).toBe(supplierKey('city tower co'));
    expect(supplierKey('شركة الأهرام')).toBe(supplierKey('شركه الاهرام'));
  });
});

describe('profit and loss, and the balance sheet', () => {
  /** A trial balance from what moved on each account, groups included, as the server sends it. */
  const trial = (moved: Record<string, number>, opening: Record<string, number> = {}): TrialBalance => {
    const under = (of: Record<string, number>, code: string) => Object.entries(of).reduce((n, [c, v]) => (c.startsWith(code) ? n + v : n), 0);
    const rows = STARTER_TREE.map(({ code, nameEn, nameAr }) => {
      const [o, m] = [under(opening, code), under(moved, code)];
      return { accountId: code, parentId: code.length === 1 ? null : code.slice(0, code.length === 2 ? 1 : 2), code, nameEn, nameAr, isLeaf: code.length === 4, depth: code.length === 4 ? 2 : code.length - 1, opening: o, debit: Math.max(m, 0), credit: Math.max(-m, 0), closing: o + m };
    });
    return { from: '2027-01', to: '2027-01', rows, totals: { opening: 0, debit: 0, credit: 0, closing: 0 } };
  };
  const january = { '1102': 40, '4101': -100, '5101': 30, '5401': 20, '5204': 10 };

  it('shows what is left after the cost of sales, then after everything', () => {
    const r = profitLoss(trial(january), trial({ '4101': -50, '5401': 60 }));
    expect([r.revenue.amount, r.sales.amount, r.gross.amount, r.costs.amount, r.profit.amount]).toEqual([100, 30, 70, 30, 40]);
    expect(r.profit.before).toBe(-10);
    expect(r.costs.rows.map((x) => [x.code, x.depth, x.amount, x.before])).toEqual([['52', 0, 10, 0], ['5204', 1, 10, 0], ['54', 0, 20, 60], ['5401', 1, 20, 60]]);
  });

  it('has two equal sides, with the profit among what the owners have', () => {
    const r = balanceSheet(trial(january, { '1102': 500, '2101': -200, '3101': -300 }));
    expect([r.assets.amount, r.liabilities.amount, r.equity.amount, r.profit.amount, r.claims.amount]).toEqual([540, 200, 300, 40, 540]);
    expect([r.assets.before, r.claims.before, r.profit.before]).toEqual([500, 500, 0]);
  });

  it('still matches after the profit is moved to retained earnings by hand', () => {
    const r = balanceSheet(trial({ ...january, '4101': 0, '5101': 0, '5401': 0, '5204': 0, '3103': -40 }));
    expect([r.assets.amount, r.profit.amount, r.claims.amount]).toEqual([40, 0, 40]);
  });
});

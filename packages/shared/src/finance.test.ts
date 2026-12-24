import { invoiceKey, invoiceLike, supplierKey } from './finance';
import { describe, expect, it } from 'vitest';
import { addMonths, fmtEgp, monthEnd, naturalBalance, nextDue, parseEgp, STARTER_TREE } from './index';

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

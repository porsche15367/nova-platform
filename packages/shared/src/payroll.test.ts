import { describe, expect, it } from 'vitest';
import { insuranceLaw, monthlyTax, timeCut, yearlyTax } from './payroll';

const egp = (n: number) => n * 100;

describe('salary tax', () => {
  it('follows the brackets after the exemption', () => {
    expect(yearlyTax(egp(60_000))).toBe(0);
    // 100,000 taxable: 15,000 at 10%, 15,000 at 15% and 30,000 at 20%.
    expect(yearlyTax(egp(120_000))).toBe(egp(1_500 + 2_250 + 6_000));
  });
  it('loses the lowest brackets on a high income', () => {
    // 650,000 taxable starts at 10%: 55,000, 15,000 at 15%, 130,000 at 20%, 200,000 at 22.5%, 250,000 at 25%.
    expect(yearlyTax(egp(670_000))).toBe(egp(5_500 + 2_250 + 26_000 + 45_000 + 62_500));
  });
  it('spreads one big month over the year and never gives tax back', () => {
    const first = monthlyTax({ months: 0, net: 0, tax: 0 }, egp(10_000));
    expect(first).toBe(Math.round(yearlyTax(egp(120_000)) / 12));
    const big = monthlyTax({ months: 1, net: egp(10_000), tax: first }, egp(50_000));
    expect(first + big).toBe(Math.round((yearlyTax(egp(360_000)) * 2) / 12));
    expect(monthlyTax({ months: 2, net: egp(60_000), tax: first + big }, 0)).toBe(0);
  });
});

describe('time and insurance', () => {
  it('counts a day as a thirtieth and forgives the free minutes', () => {
    expect(timeCut({ absent: 2, unpaid: 50, minutes: 90 }, egp(9_000), 480, 60, egp(9_000))).toEqual({ absence: egp(600), unpaid: egp(150), late: 1_875 });
    expect(timeCut({ absent: 0, unpaid: 0, minutes: 900 }, egp(9_000), 480, null, egp(9_000)).late).toBe(0);
  });
  it('never takes off more than was earned', () => {
    const c = timeCut({ absent: 40, unpaid: 1000, minutes: 999 }, egp(9_000), 480, 0, egp(9_000));
    expect(c.absence + c.unpaid + c.late).toBe(egp(9_000));
  });
  it('uses the figures of the year', () => {
    expect(insuranceLaw('2026-12').employee).toBe(1100);
    expect(insuranceLaw('2027-01').employee).toBe(1150);
  });
});

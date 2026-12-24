import { describe, expect, it } from 'vitest';
import { addMonthsToDay, evenPlan, parsePercent, planInstallments, planProblem, planTotal } from './payment-plans';

describe('payment plans', () => {
  it('moves a day by months, staying inside short months', () => {
    expect(addMonthsToDay('2026-12-31', 2)).toBe('2027-02-28');
    expect(addMonthsToDay('2026-12-15', 12)).toBe('2027-12-15');
  });

  it('always adds up to the price', () => {
    const steps = evenPlan(500, 28, 3);
    expect(planTotal(steps)).toBe(10_000);
    expect(planProblem(steps)).toBeNull();
    const list = planInstallments(3_333_333, '2026-12-24', steps);
    expect(list).toHaveLength(29);
    expect(list.reduce((n, x) => n + x.amount, 0)).toBe(333_333_300);
    expect(list[0]).toEqual({ position: 1, percent: 500, amount: 16_666_665, dueDate: '2026-12-24' });
    // The largest price a deal can hold stays exact.
    expect(planInstallments(100_000_000_000, '2026-01-01', steps).reduce((n, x) => n + x.amount, 0)).toBe(10_000_000_000_000);
  });

  it('puts fixed days in due order', () => {
    const list = planInstallments(1000, '2026-12-01', [
      { percent: 9000, months: 12, date: null },
      { percent: 1000, months: null, date: '2027-01-10' },
    ]);
    expect(list.map((x) => [x.dueDate, x.amount])).toEqual([['2027-01-10', 10_000], ['2027-12-01', 90_000]]);
  });

  it('refuses plans that are empty, odd or not 100%', () => {
    expect(planProblem([])).toBe('none');
    expect(planProblem([{ percent: 9999, months: 0, date: null }])).toBe('total');
    expect(planProblem([{ percent: 10_000, months: null, date: null }])).toBe('step');
    expect(parsePercent('٣٫٢١%')).toBe(321);
    expect(parsePercent('101')).toBeNull();
  });
});

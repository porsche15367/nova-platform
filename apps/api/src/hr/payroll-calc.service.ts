import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, gte, inArray, isNull, lt, lte, ne, sql } from 'drizzle-orm';
import {
  CALENDAR_KINDS,
  FUND_RATE,
  insuranceLaw,
  minutesOf,
  monthEnd,
  monthlyTax,
  PAY_DAYS,
  PENALTY_DAYS,
  takesOff,
  timeCut,
  type InsuranceLaw,
  type PayFlag,
  type PayLine,
  type PayMethod,
  type SlipTime,
  type TimeOff,
} from '@nova/shared';
import { addDays, businessDay } from '../common/time';
import { DB } from '../common/tokens';
import type { Db, DbOrTx } from '../database/db';
import { attendanceDays, attendanceFixes, attendanceRules, clients, commissionApprovals, commissionParts, commissionShares, deals, employeeLeavings, employees, employeeSalaries, leaveRequests, payrollExtras, payrollRuns, payrollSettings, payrollSlips, users } from '../database/schema';
import { unusedDays } from './leave.service';

type Employee = typeof employees.$inferSelect;
type Salary = typeof employeeSalaries.$inferSelect;
type Slip = typeof payrollSlips.$inferSelect;
export type Settings = typeof payrollSettings.$inferSelect;
export type Run = typeof payrollRuns.$inferSelect;

/** One person's month as it stands now. */
export interface Draft {
  e: Employee;
  lines: PayLine[];
  time: SlipTime;
  gross: number;
  taxable: number;
  tax: number;
  net: number;
  companyInsurance: number;
  method: PayMethod;
  flags: PayFlag[];
  repayments: Array<{ advanceId: string; amount: number }>;
  approvalIds: string[];
  /** Their last salary: how they leave, and the unused days of leave it pays, in hundredths. */
  last: { leavingId: string; days: number } | null;
}
/** A month and the days whose attendance it counts. */
interface Period {
  month: string;
  from: string;
  through: string;
}

/** This many sent payrolls before this one are worked out again, for days and salaries that were corrected later. */
const CORRECT_BACK = 2;
const USUAL_DAY = 480;
const groupBy = <T>(rows: T[], key: (r: T) => string) => {
  const by = new Map<string, T[]>();
  for (const r of rows) by.set(key(r), [...(by.get(key(r)) ?? []), r]);
  return by;
};
const sumOf = (list: number[]) => list.reduce((n, x) => n + x, 0);

/** Works a month's pay out from the employee files, attendance, leave, approved commission and advances. */
@Injectable()
export class PayrollCalc {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** Attendance is counted from where the last payroll stopped until yesterday, or the end of the month. */
  async period(db: DbOrTx, companyId: string, month: string): Promise<Period> {
    const [last] = await db
      .select({ through: payrollRuns.throughDay })
      .from(payrollRuns)
      .where(and(eq(payrollRuns.companyId, companyId), lt(payrollRuns.month, month), sql`${payrollRuns.status} <> 'DRAFT'`))
      .orderBy(desc(payrollRuns.month))
      .limit(1);
    const from = last?.through ? addDays(last.through, 1) : `${month}-01`;
    const yesterday = addDays(businessDay(), -1);
    const through = yesterday < monthEnd(month) ? yesterday : monthEnd(month);
    return { month, from, through: through < from ? addDays(from, -1) : through };
  }

  async month(db: DbOrTx, s: Settings, month: string, runId: string | null): Promise<{ period: Period; people: Draft[] }> {
    const { companyId } = s;
    const period = await this.period(db, companyId, month);
    const back = await db
      .select()
      .from(payrollRuns)
      .where(and(eq(payrollRuns.companyId, companyId), lt(payrollRuns.month, month), sql`${payrollRuns.status} <> 'DRAFT'`))
      .orderBy(desc(payrollRuns.month))
      .limit(CORRECT_BACK);
    const before: Period[] = back.map((r) => ({ month: r.month, from: r.fromDay!, through: r.throughDay! }));
    const periods = [period, ...before];
    const first = `${periods.at(-1)!.month}-01`;
    const start = `${month}-01`;

    const list = await db.select().from(employees).where(eq(employees.companyId, companyId)).orderBy(asc(employees.name), asc(employees.id));
    const salaries = await db
      .select()
      .from(employeeSalaries)
      .where(and(eq(employeeSalaries.companyId, companyId), eq(employeeSalaries.status, 'APPROVED')))
      .orderBy(desc(employeeSalaries.startsOn), desc(employeeSalaries.createdAt));
    const slips = await db
      .select({ s: payrollSlips, month: payrollRuns.month })
      .from(payrollSlips)
      .innerJoin(payrollRuns, eq(payrollRuns.id, payrollSlips.runId))
      .where(and(eq(payrollSlips.companyId, companyId), lt(payrollRuns.month, month), gte(payrollRuns.month, [first.slice(0, 7), `${month.slice(0, 4)}-01`].sort()[0])));
    const [rules] = await db.select().from(attendanceRules).where(eq(attendanceRules.companyId, companyId)).orderBy(desc(attendanceRules.id)).limit(1);
    const days = await db
      .select({ employeeId: attendanceDays.employeeId, day: attendanceDays.day, status: attendanceDays.status, late: attendanceDays.late, early: attendanceDays.early })
      .from(attendanceDays)
      .where(and(eq(attendanceDays.companyId, companyId), gte(attendanceDays.day, first), lte(attendanceDays.day, period.through)));
    const leaves = await db
      .select()
      .from(leaveRequests)
      .where(and(eq(leaveRequests.companyId, companyId), eq(leaveRequests.status, 'APPROVED'), lt(leaveRequests.pay, 100), gte(leaveRequests.toDay, first), lte(leaveRequests.fromDay, period.through)));
    const waiting = await db.selectDistinct({ id: attendanceFixes.employeeId }).from(attendanceFixes).where(and(eq(attendanceFixes.companyId, companyId), eq(attendanceFixes.status, 'PENDING'), lte(attendanceFixes.day, period.through)));
    const asked = await db.selectDistinct({ id: leaveRequests.employeeId }).from(leaveRequests).where(and(eq(leaveRequests.companyId, companyId), inArray(leaveRequests.status, ['MANAGER', 'HR']), lte(leaveRequests.fromDay, period.through)));
    const off = await db.select({ id: employees.id }).from(employees).innerJoin(users, eq(users.id, employees.userId)).where(and(eq(employees.companyId, companyId), eq(users.isActive, false)));
    const extras = runId ? await db.select().from(payrollExtras).where(eq(payrollExtras.runId, runId)).orderBy(asc(payrollExtras.createdAt)) : [];
    const shares = await db
      .select({ v: commissionApprovals, unit: deals.unit, client: clients.name })
      .from(commissionApprovals)
      .innerJoin(commissionShares, and(eq(commissionShares.entryId, commissionApprovals.entryId), eq(commissionShares.userId, commissionApprovals.userId)))
      .innerJoin(commissionParts, eq(commissionParts.id, commissionShares.partId))
      .innerJoin(deals, eq(deals.id, commissionParts.dealId))
      .innerJoin(clients, eq(clients.id, deals.clientId))
      .where(and(eq(commissionApprovals.companyId, companyId), isNull(commissionApprovals.runId), ne(deals.financeStatus, 'CANCELLED'), lt(commissionApprovals.approvedOn, start)))
      .orderBy(asc(commissionApprovals.approvedOn), asc(commissionApprovals.id));
    const leavings = groupBy(await db.select().from(employeeLeavings).where(and(eq(employeeLeavings.companyId, companyId), inArray(employeeLeavings.status, ['ACCEPTED', 'DONE']))).orderBy(desc(employeeLeavings.createdAt)), (l) => l.employeeId);
    const advances = await this.advances(db, companyId, period.through);

    const of = <T extends { employeeId: string }>(rows: T[]) => groupBy(rows, (r) => r.employeeId);
    const [bySalary, byDays, byLeave, byExtra, byAdvance] = [of(salaries), of(days), of(leaves), of(extras), of(advances)];
    const bySlip = groupBy(slips, (x) => x.s.employeeId);
    const late = new Set(waiting.map((w) => w.id));
    const leaveWaits = new Set(asked.map((w) => w.id));
    const loginOff = new Set(off.map((w) => w.id));
    const law: Omit<InsuranceLaw, 'from'> = s.law ?? insuranceLaw(month);

    const people: Draft[] = [];
    for (const file of list) {
      const leaving = leavings.get(file.id)?.[0];
      // Someone who gave notice is paid until the agreed last day, even before their file is closed.
      const e = { ...file, leftOn: file.leftOn ?? leaving?.lastDay ?? null };
      const mine = bySalary.get(e.id) ?? [];
      const old = bySlip.get(e.id) ?? [];
      const flags: PayFlag[] = [];
      const [endsAt, startsAt] = [e.endsAt ?? rules?.endsAt, e.startsAt ?? rules?.startsAt];
      const dayMinutes = startsAt && endsAt ? Math.max(60, minutesOf(endsAt.slice(0, 5)) - minutesOf(startsAt.slice(0, 5))) : USUAL_DAY;
      const works = (p: Period) => !((e.startDate && e.startDate > monthEnd(p.month)) || (e.leftOn && e.leftOn < `${p.month}-01`));

      /** Salary and allowances for a month, and what its days take off. */
      const pay = (p: Period, minutes: number, free: number | null) => {
        const base = this.salary(e, mine, p.month);
        const off = this.off(p, byDays.get(e.id) ?? [], byLeave.get(e.id) ?? []);
        const cut = timeCut(off, base.monthly, minutes, free, base.salary + base.allowances);
        return { base, off, cut, earned: base.salary + base.allowances - cut.absence - cut.unpaid - cut.late };
      };
      const now = pay(period, dayMinutes, s.freeMinutes);
      const lines: PayLine[] = [];
      const add = (l: PayLine) => l.amount && lines.push(l);
      const time: SlipTime = { dayMinutes, free: s.freeMinutes, earned: {} };
      if (works(period)) {
        add({ kind: 'SALARY', amount: now.base.salary });
        add({ kind: 'ALLOWANCES', amount: now.base.allowances });
        add({ kind: 'ABSENCE', amount: -now.cut.absence, count: now.off.absent });
        add({ kind: 'UNPAID', amount: -now.cut.unpaid, count: now.off.unpaid / 100 });
        add({ kind: 'LATE', amount: -now.cut.late, count: now.off.minutes });
        time.earned[month] = now.earned;
        if (now.base.missing) flags.push('NO_SALARY');
      }

      // What later corrections, a late raise or an early leaving changed in the payrolls before.
      const month0 = e.leftOn?.slice(0, 7);
      const last = leaving && !leaving.settledRunId && leaving.lastDay <= monthEnd(month) && leaving.lastDay >= `${s.firstMonth}-01` ? { leavingId: leaving.id, days: await unusedDays(db, e, leaving.lastDay) } : null;
      const unused = last ? Math.round((this.salary(e, mine, month0!).monthly * last.days) / 100 / PAY_DAYS) : 0;
      if (last) add({ kind: 'LEAVE_DAYS', amount: unused, count: last.days / 100 });
      let room = now.earned + unused;
      const corrections: PayLine[] = [];
      for (const p of before) {
        const paid = sumOf(old.map((x) => x.s.time.earned[p.month] ?? 0));
        const slip = old.find((x) => x.month === p.month)?.s;
        // The days between a payroll and someone's last one were counted by no other.
        const days = p.month === month0 && e.leftOn! > p.through ? { ...p, through: e.leftOn! < period.through ? e.leftOn! : period.through } : p;
        const should = works(p) ? pay(days, slip?.time.dayMinutes ?? dayMinutes, slip ? slip.time.free : s.freeMinutes).earned : 0;
        // What this month can't cover waits for the next one.
        const change = Math.max(-Math.max(0, room), should - paid);
        if (!change) continue;
        corrections.push({ kind: 'CORRECTION', amount: change, note: p.month });
        time.earned[p.month] = change;
        room += change;
      }
      lines.push(...corrections.reverse());

      const approved = e.userId ? shares.filter((x) => x.v.userId === e.userId) : [];
      for (const x of approved) add({ kind: 'COMMISSION', amount: x.v.amount, note: `${x.unit} · ${x.client}`, ref: x.v.id });
      const own = byExtra.get(e.id) ?? [];
      for (const x of own) add({ kind: x.kind, amount: takesOff(x.kind) ? -x.amount : x.amount, note: x.reason, ref: x.id });
      if (!lines.length && !flags.length) continue;
      if (last && lines.length) flags.unshift('LAST_PAY');

      const gross = sumOf(lines.map((l) => l.amount));
      const penalties = sumOf(own.filter((x) => x.kind === 'PENALTY').map((x) => x.amount));
      if (penalties > Math.round((now.base.monthly * PENALTY_DAYS) / PAY_DAYS)) flags.push('PENALTY_LIMIT');
      if (late.has(e.id)) flags.push('FIXES_WAITING');
      if (leaveWaits.has(e.id)) flags.push('LEAVE_WAITING');
      // Nobody whose login is off is ever counted absent, so they would be paid in full for good.
      if (loginOff.has(e.id) && !e.leftOn) flags.push('LOGIN_OFF');

      // Law 148 of 2019, article 115: not for a first month that isn't whole, and in full for the last one.
      let [insurance, companyInsurance] = [0, 0];
      if (s.insurance && works(period)) {
        if (!e.insuranceNumber) flags.push('NOT_INSURED');
        else if ((!e.startDate || e.startDate <= start) && (e.insuredPay ?? now.base.monthly)) {
          const on = Math.min(law.max, Math.max(law.min, e.insuredPay ?? now.base.monthly));
          insurance = Math.min(Math.max(0, gross), Math.round((on * law.employee) / 10_000));
          companyInsurance = Math.round((on * law.employer) / 10_000);
        }
      }
      const taxable = Math.max(0, gross - insurance);
      const year = old.filter((x) => x.month.slice(0, 4) === month.slice(0, 4)).map((x) => x.s);
      const tax = s.tax ? Math.min(taxable, monthlyTax({ months: year.length, net: sumOf(year.map((x: Slip) => x.taxable)), tax: sumOf(year.map((x: Slip) => x.tax)) }, taxable)) : 0;
      const fund = s.tax ? Math.min(taxable - tax, Math.round((Math.max(0, gross) * FUND_RATE) / 10_000)) : 0;
      add({ kind: 'INSURANCE', amount: -insurance });
      add({ kind: 'TAX', amount: -tax });
      add({ kind: 'FUND', amount: -fund });

      let net = gross - insurance - tax - fund;
      const repayments: Draft['repayments'] = [];
      for (const x of byAdvance.get(e.id) ?? []) {
        // Someone who is leaving pays the rest back at once, as far as the pay covers it.
        const due = e.leftOn && e.leftOn <= monthEnd(month) ? x.left : Math.min(x.left, Math.ceil(x.amount / x.months));
        const amount = Math.min(due, Math.max(0, net));
        if (!amount) continue;
        net -= amount;
        repayments.push({ advanceId: x.id, amount });
        add({ kind: 'ADVANCE', amount: -amount, ref: x.id });
      }
      if (net < 0) flags.push('NEGATIVE');
      const method: PayMethod = e.bankAccount && s.bankAccountId ? 'BANK' : 'CASH';
      if (method === 'CASH' && s.bankAccountId && net > 0) flags.push('NO_BANK');
      people.push({ e, lines, time, gross, taxable, tax, net, companyInsurance, method, flags, repayments, approvalIds: approved.map((x) => x.v.id), last });
    }
    return { period, people };
  }

  /** A month's salary by the salaries in force on each of its days, for the days they worked here. */
  private salary(e: Employee, list: Salary[], month: string) {
    const [first, last] = [`${month}-01`, monthEnd(month)];
    const length = Number(last.slice(8));
    const parts = new Map<Salary, number>();
    let missing = false;
    let monthly = 0;
    for (let day = first; day <= last; day = addDays(day, 1)) {
      if ((e.startDate && day < e.startDate) || (e.leftOn && day > e.leftOn)) continue;
      const s = list.find((x) => x.startsOn <= day);
      if (!s) {
        missing = true;
        continue;
      }
      parts.set(s, (parts.get(s) ?? 0) + 1);
      monthly = s.salary + s.allowances;
    }
    const share = (of: (s: Salary) => number) => sumOf([...parts].map(([s, n]) => Math.round((of(s) * n) / length)));
    return { salary: share((s) => s.salary), allowances: share((s) => s.allowances), monthly, missing };
  }

  private off(p: Period, days: Array<{ day: string; status: string; late: number; early: number }>, leaves: Array<typeof leaveRequests.$inferSelect>): TimeOff {
    const inside = days.filter((d) => d.day >= p.from && d.day <= p.through);
    const came = new Set(inside.filter((d) => d.status === 'PRESENT').map((d) => d.day));
    let unpaid = 0;
    for (const l of leaves) {
      if (l.kind === 'HOURS') continue;
      // Every day of the leave counts, with the weekends inside it, because a day is a thirtieth of the month.
      for (let day = l.fromDay < p.from ? p.from : l.fromDay; day <= l.toDay && day <= p.through; day = addDays(day, 1)) if (CALENDAR_KINDS.includes(l.kind) || !came.has(day)) unpaid += 100 - l.pay;
    }
    return { absent: inside.filter((d) => d.status === 'ABSENT').length, unpaid, minutes: sumOf(inside.map((d) => d.late + d.early)) };
  }

  /** Advances that were handed over by a day, with what is still to be paid back. */
  async advances(db: DbOrTx, companyId: string, day: string, employeeId?: string): Promise<Array<{ id: string; employeeId: string; amount: number; months: number; left: number }>> {
    const { rows } = await db.execute(sql`
      select a.id, a.employee_id, a.amount, a.months, a.amount - coalesce((select sum(r.amount) from advance_repayments r where r.advance_id = a.id), 0) as left
        from employee_advances a join finance_payments p on p.advance_id = a.id and p.status = 'PAID' and finance_payment_live(p.id)
       where a.company_id = ${companyId} and p.paid_on <= ${day}::date and ${employeeId ? sql`a.employee_id = ${employeeId}` : sql`true`} order by p.paid_on, a.id`);
    return rows.map((r) => ({ id: r.id as string, employeeId: r.employee_id as string, amount: Number(r.amount), months: r.months as number, left: Number(r.left) })).filter((x) => x.left > 0);
  }

  /** The people behind frozen payslips. */
  async slips(db: DbOrTx, runIds: string[]) {
    if (!runIds.length) return [];
    return db
      .select({ s: payrollSlips, e: employees })
      .from(payrollSlips)
      .innerJoin(employees, eq(employees.id, payrollSlips.employeeId))
      .where(inArray(payrollSlips.runId, runIds))
      .orderBy(asc(employees.name), asc(employees.id));
  }
}

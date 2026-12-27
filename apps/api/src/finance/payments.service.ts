import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, desc, eq, gt, ilike, inArray, isNull, ne, or, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { fmtEgp, type AccountName, type Page, type PayMethod, type PaymentDecision, type PaymentDetail, type PaymentInput, type PaymentItem, type PaymentStatus } from '@nova/shared';
import type { CompanyActor } from '../auth/decorators';
import { keyset, type Key } from '../common/page';
import { businessDay, minutesFromNow } from '../common/time';
import { DB } from '../common/tokens';
import type { Db, DbOrTx, Tx } from '../database/db';
import { financeAccounts, financeApprovals, financeBooks, financeCheques, financeEntries, financeInvoices, financeLines, financePaymentLines, financePayments, financeSettlements, financeSuppliers, employeeAdvances, employees, notifications, payrollRuns, teamPayouts, users } from '../database/schema';
import { NotificationsService } from '../notifications/notifications.service';
import { keepsFiles } from '../hr/employment';
import { OrgService } from '../org/org.service';
import { payrollOn } from './payroll-on';
import { ApproverService } from './approver.service';
import { BooksService } from './books.service';
import { RegularsService } from './regulars.service';
import { EntriesService } from './entries.service';
import { TeamPayoutsService } from './team-payouts.service';
import { asRefusal, refuse } from './finance.errors';

type Payment = typeof financePayments.$inferSelect;
const KEYS: Key[] = [{ col: financePayments.number, dir: 'desc', cast: 'int' }];
/** Several payments sent close together ring the approver once; the page lists them all. */
const QUIET_MINUTES = 10;
const preparer = alias(users, 'preparer');
const decider = alias(users, 'decider');
const absent = alias(users, 'absent');
const drawnOn = alias(financeAccounts, 'drawn_on');
const passed = alias(financeCheques, 'passed');

const COLUMNS = {
  id: financePayments.id,
  number: financePayments.number,
  kind: financePayments.kind,
  status: financePayments.status,
  version: financePayments.version,
  heldKind: financePayments.heldKind,
  settleBy: financePayments.settleBy,
  regularId: financePayments.regularId,
  regularDue: financePayments.regularDue,
  payee: financePayments.payee,
  memo: financePayments.memo,
  amount: financePayments.amount,
  alreadyPaid: financePayments.alreadyPaid,
  dueDate: financePayments.dueDate,
  createdAt: financePayments.createdAt,
  paidOn: financePayments.paidOn,
  reference: financePayments.reference,
  staffEmployeeId: financePayments.staffEmployeeId,
  reversesEntryId: financePayments.reversesEntryId,
  preparedByName: preparer.name,
  accountId: financeAccounts.id,
  accountCode: financeAccounts.code,
  accountNameEn: financeAccounts.nameEn,
  accountNameAr: financeAccounts.nameAr,
  chequeNumber: financePayments.chequeNumber,
  drawnOn: { id: drawnOn.id, code: drawnOn.code, nameEn: drawnOn.nameEn, nameAr: drawnOn.nameAr },
  passed: { id: passed.id, number: passed.number, bank: passed.bank, party: passed.party, dueDate: passed.dueDate },
  unusual: sql<boolean>`${financePayments.teamUserId} is not null and exists (select 1 from team_payouts x join commission_shares s on s.entry_id = x.entry_id and s.user_id = x.user_id where x.payment_id = ${financePayments.id} and s.usual is not null)`,
  givenId: sql<string | null>`(select c.id from finance_cheques c where c.payment_id = ${financePayments.id} and c.direction = 'OUT')`,
};

/** Money going out: the accountant prepares it, the approver decides, the accountant marks it paid, and only then is it booked. */
@Injectable()
export class PaymentsService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly books: BooksService,
    private readonly entries: EntriesService,
    private readonly approver: ApproverService,
    private readonly notify: NotificationsService,
    private readonly regulars: RegularsService,
    private readonly payouts: TeamPayoutsService,
    private readonly org: OrgService,
  ) {}

  private select<X extends Record<string, SQL<string | null>>>(extra: X) {
    return this.db
      .select({ ...COLUMNS, ...extra })
      .from(financePayments)
      .innerJoin(preparer, eq(preparer.id, financePayments.preparedBy))
      .leftJoin(financeAccounts, eq(financeAccounts.id, financePayments.moneyAccountId))
      .leftJoin(drawnOn, eq(drawnOn.id, financePayments.chequeBankId))
      .leftJoin(passed, eq(passed.id, financePayments.passChequeId));
  }

  /** Every decision on these payments, newest first. */
  private async decisions(ids: string[]): Promise<Map<string, PaymentDecision[]>> {
    const out = new Map<string, PaymentDecision[]>();
    if (!ids.length) return out;
    const rows = await this.db
      .select({
        paymentId: financeApprovals.paymentId,
        decision: financeApprovals.decision,
        byName: decider.name,
        forName: absent.name,
        reason: financeApprovals.reason,
        at: financeApprovals.createdAt,
        version: financeApprovals.version,
      })
      .from(financeApprovals)
      .innerJoin(decider, eq(decider.id, financeApprovals.decidedBy))
      .leftJoin(absent, eq(absent.id, financeApprovals.standingInFor))
      .where(inArray(financeApprovals.paymentId, ids))
      .orderBy(desc(financeApprovals.id));
    for (const { paymentId, at, ...d } of rows) out.set(paymentId, [...(out.get(paymentId) ?? []), { ...d, at: at.toISOString() }]);
    return out;
  }

  async list(a: CompanyActor, q: { status?: PaymentStatus; q?: string; limit?: number; cursor?: string }): Promise<Page<PaymentItem>> {
    const k = keyset(KEYS, q, { status: q.status, q: q.q });
    const text = q.q?.trim().replace(/^#/, '').replace(/[%_\\]/g, '');
    const rows = await this.select(k.select)
      .where(
        and(
          eq(financePayments.companyId, a.companyId),
          q.status ? eq(financePayments.status, q.status) : undefined,
          text ? or(ilike(financePayments.payee, `%${text}%`), ilike(financePayments.memo, `%${text}%`), ilike(financePayments.chequeNumber, `%${text}%`), sql`${financePayments.number}::text = ${text}`) : undefined,
          k.where,
        ),
      )
      .orderBy(...k.orderBy)
      .limit(k.limit);
    const page = k.page(rows, (r) => r);
    const decisions = await this.decisions(page.items.map((r) => r.id));
    return { ...page, items: page.items.map((r) => toItem(r, decisions.get(r.id)?.[0] ?? null)) };
  }

  async get(a: CompanyActor, id: string): Promise<PaymentDetail> {
    const [p] = await this.select({}).where(and(eq(financePayments.id, id), eq(financePayments.companyId, a.companyId)));
    if (!p) throw new NotFoundException('Payment not found');
    const names = { accountCode: financeAccounts.code, accountNameEn: financeAccounts.nameEn, accountNameAr: financeAccounts.nameAr };
    // A reversal gives back what its entry recorded, so it shows that entry's other side.
    const lines = p.reversesEntryId
      ? await this.db
          .select({ accountId: financeLines.accountId, ...names, amount: sql<number>`(-${financeLines.amount})`.mapWith(Number), memo: financeLines.memo })
          .from(financeLines)
          .innerJoin(financeAccounts, eq(financeAccounts.id, financeLines.accountId))
          .where(eq(financeLines.entryId, p.reversesEntryId))
          .orderBy(asc(financeLines.position))
      : await this.db
          .select({ accountId: financePaymentLines.accountId, ...names, amount: financePaymentLines.amount, memo: financePaymentLines.memo })
          .from(financePaymentLines)
          .innerJoin(financeAccounts, eq(financeAccounts.id, financePaymentLines.accountId))
          .where(eq(financePaymentLines.paymentId, id))
          .orderBy(asc(financePaymentLines.position));
    const linked = await this.db
      .select({ id: financeEntries.id, number: financeEntries.number, paymentId: financeEntries.paymentId })
      .from(financeEntries)
      .where(or(eq(financeEntries.paymentId, id), p.reversesEntryId ? eq(financeEntries.id, p.reversesEntryId) : undefined));
    const entry = linked.find((e) => e.paymentId === id);
    const reverses = linked.find((e) => e.id === p.reversesEntryId);
    const decisions = (await this.decisions([id])).get(id) ?? [];
    const [supplier] = await this.db
      .select({ id: financeSuppliers.id, name: financeSuppliers.name })
      .from(financePayments)
      .innerJoin(financeSuppliers, eq(financeSuppliers.id, financePayments.supplierId))
      .where(eq(financePayments.id, id));
    const [run] = await this.db.select({ month: payrollRuns.month, method: financePayments.payMethod }).from(financePayments).innerJoin(payrollRuns, eq(payrollRuns.id, financePayments.payrollRunId)).where(eq(financePayments.id, id));
    const invoices = await this.db
      .select({ id: financeInvoices.id, number: financeInvoices.number, supplierNumber: financeInvoices.supplierNumber, date: financeInvoices.date, total: financeInvoices.amount, amount: financeSettlements.amount })
      .from(financeSettlements)
      .innerJoin(financeInvoices, eq(financeInvoices.id, financeSettlements.invoiceId))
      .where(eq(financeSettlements.paymentId, id))
      .orderBy(asc(financeInvoices.dueDate), asc(financeInvoices.number));
    return {
      ...toItem(p, decisions[0] ?? null),
      settleBy: p.settleBy,
      staffEmployeeId: p.staffEmployeeId,
      regular: p.regularId ? { id: p.regularId, due: p.regularDue! } : null,
      supplier: supplier ?? null,
      invoices,
      held: p.heldKind ? { kind: p.heldKind, amount: -lines.filter((l) => l.amount < 0).reduce((n, l) => n + l.amount, 0) } : null,
      team: await this.payouts.ofPayment(id),
      payroll: run ? { month: run.month, method: run.method! } : null,
      lines,
      decisions,
      entry: entry ? { id: entry.id, number: entry.number! } : null,
      reverses: reverses ? { id: reverses.id, number: reverses.number! } : null,
    };
  }

  // ---------- preparing ----------

  /** Staff cash, paying the team, and paying a supplier: the payee and the lines come from the supplier and their invoices, so the approver sees each one. */
  private async fill(tx: Tx, companyId: string, b: PaymentInput): Promise<PaymentInput> {
    if (b.staff) return { ...b, payee: await this.staffPerson(tx, companyId, b), supplier: null, lines: [{ accountId: await this.books.accountFor(tx, companyId, 'STAFF_CASH'), amount: b.staff.amount }] };
    if (b.advanceId) {
      const [x] = await tx.select({ e: employeeAdvances, name: employees.name }).from(employeeAdvances).innerJoin(employees, eq(employees.id, employeeAdvances.employeeId)).where(and(eq(employeeAdvances.id, b.advanceId), eq(employeeAdvances.companyId, companyId)));
      if (!x) throw new NotFoundException('Advance not found');
      if (x.e.status !== 'AGREED') refuse('ADVANCE_STATE');
      return { ...b, payee: x.name, supplier: null, lines: [{ accountId: await this.books.accountFor(tx, companyId, 'ADVANCES'), amount: x.e.amount, memo: x.e.reason }] };
    }
    if (b.team) {
      // Once payroll is on, commission reaches people with their salary, after the CEO approves it.
      const [file] = await tx.select({ id: employees.id }).from(employees).where(and(eq(employees.companyId, companyId), eq(employees.userId, b.team.id)));
      if (file && (await payrollOn(tx, companyId))) refuse('PAYROLL_PAYS');
      const { name, units } = await this.payouts.payee(tx, companyId, b.team.id, b.team.shares.map((s) => s.id));
      const accountId = await this.books.accountFor(tx, companyId, 'TEAM_OWED');
      return { ...b, payee: name, supplier: null, lines: b.team.shares.map((s) => ({ accountId, amount: s.amount, memo: units.get(s.id) ?? refuse('SHARE_STATE') })) };
    }
    if (!b.supplier) return b;
    const { id, ahead, invoices, held } = b.supplier;
    const [s] = await tx.select().from(financeSuppliers).where(and(eq(financeSuppliers.id, id), eq(financeSuppliers.companyId, companyId)));
    if (!s) throw new NotFoundException('Supplier not found');
    if (!s.active) refuse('SUPPLIER_CLOSED');
    const accountId = await this.books.accountFor(tx, companyId, 'SUPPLIERS');
    const rows = invoices.length ? await tx.select().from(financeInvoices).where(and(eq(financeInvoices.supplierId, id), inArray(financeInvoices.id, invoices.map((i) => i.id)))) : [];
    const by = new Map(rows.map((r) => [r.id, r]));
    const lines = invoices.map((i) => ({ accountId, amount: i.amount, memo: `${by.get(i.id)?.supplierNumber ?? refuse('INVOICE_STATE')}` }));
    if (ahead) lines.push({ accountId, amount: ahead, memo: '' });
    if (held) {
      if (held.amount >= lines.reduce((n, l) => n + l.amount, 0)) refuse('TAX_HELD');
      lines.push({ accountId: await this.books.accountFor(tx, companyId, 'TAX_HELD'), amount: -held.amount, memo: '' });
    }
    return { ...b, payee: s.name, lines };
  }

  /** Who takes staff cash: one of the employees, so the cash is on a real person and never settled or approved by them. */
  private async staffPerson(tx: Tx, companyId: string, b: PaymentInput): Promise<string> {
    if (!b.staff?.employeeId) return (await keepsFiles(tx, companyId)) ? refuse('STAFF_PERSON') : b.payee;
    const [e] = await tx.select({ name: employees.name }).from(employees).where(and(eq(employees.id, b.staff.employeeId), eq(employees.companyId, companyId), isNull(employees.leftOn)));
    return e?.name ?? refuse('STAFF_PERSON');
  }

  /** Links the payment to its invoices or shares. The database refuses more than is left on any of them. */
  private async settle(tx: Tx, companyId: string, paymentId: string, b: PaymentInput) {
    await tx.delete(financeSettlements).where(eq(financeSettlements.paymentId, paymentId));
    await tx.delete(teamPayouts).where(eq(teamPayouts.paymentId, paymentId));
    for (const s of [...(b.team?.shares ?? [])].sort((x, y) => x.id.localeCompare(y.id))) await tx.insert(teamPayouts).values({ companyId, paymentId, entryId: s.id, userId: b.team!.id, amount: s.amount });
    // In id order, so two payments on the same invoices can't block each other.
    for (const i of [...(b.supplier?.invoices ?? [])].sort((x, y) => x.id.localeCompare(y.id)))
      await tx.insert(financeSettlements).values({ companyId, paymentId, invoiceId: i.id, amount: i.amount });
  }

  /** Checks what is being paid and how, and says which money account it leaves: cash, Cheques given, or Cheques received. */
  private async check(tx: Tx, companyId: string, b: PaymentInput) {
    if (!b.lines.length) refuse('PAYMENT_LINES');
    const from = b.passChequeId ? null : b.moneyAccountId;
    if (!b.passChequeId && !from) refuse('PAYMENT_ACCOUNT');
    const ids = [...new Set([...(from ? [from] : []), ...b.lines.map((l) => l.accountId)])];
    const rows = await tx.select().from(financeAccounts).where(and(eq(financeAccounts.companyId, companyId), inArray(financeAccounts.id, ids)));
    if (rows.length !== ids.length || rows.some((r) => !r.isLeaf)) refuse('NOT_LEAF');
    if (rows.some((r) => !r.active)) refuse('CLOSED_ACCOUNT');
    const by = new Map(rows.map((r) => [r.id, r]));
    if (from && by.get(from)!.moneyKind !== 'CASH') refuse('PAYMENT_ACCOUNT');
    if (b.lines.some((l) => by.get(l.accountId)!.moneyKind)) refuse('PAYMENT_LINES');
    // Otherwise nobody would be asked to settle it.
    if (!b.staff && rows.some((r) => r.purpose === 'STAFF_CASH')) refuse('STAFF_ACCOUNT');
    if (rows.some((r) => r.purpose === 'SALARIES' || r.purpose === 'SALARIES_DUE') && (await payrollOn(tx, companyId))) refuse('PAYROLL_ACCOUNT');
    if (!b.advanceId && rows.some((r) => r.purpose === 'ADVANCES') && (await payrollOn(tx, companyId))) refuse('ADVANCE_ACCOUNT');
    if (!b.team) await this.payouts.assertExtra(tx, companyId, b.lines.filter((l) => by.get(l.accountId)!.purpose === 'TEAM_OWED'));
    const amount = b.lines.reduce((n, l) => n + l.amount, 0);
    const none = { chequeNumber: null, chequeBankId: null, passChequeId: null };
    if (b.passChequeId) {
      const [c] = await tx.select().from(financeCheques).where(and(eq(financeCheques.id, b.passChequeId), eq(financeCheques.companyId, companyId)));
      if (!c || c.direction !== 'IN' || c.status !== 'WAITING') refuse('CHEQUE_STATE');
      if (c.amount !== amount) refuse('CHEQUE_AMOUNT');
      return { ...none, passChequeId: c.id, moneyAccountId: c.holdAccountId, amount };
    }
    if (b.chequeNumber) {
      if (!b.dueDate) refuse('CHEQUE_DETAILS');
      const [used] = await tx
        .select({ id: financeCheques.id })
        .from(financeCheques)
        .where(and(eq(financeCheques.bankAccountId, from!), eq(financeCheques.direction, 'OUT'), eq(financeCheques.number, b.chequeNumber), ne(financeCheques.status, 'CANCELLED')));
      if (used) refuse('CHEQUE_TAKEN');
      return { ...none, chequeNumber: b.chequeNumber, chequeBankId: from!, moneyAccountId: await this.books.chequeAccount(tx, companyId, 'OUT'), amount };
    }
    return { ...none, moneyAccountId: from!, amount };
  }

  private async writeLines(tx: Tx, companyId: string, paymentId: string, b: PaymentInput) {
    await tx
      .insert(financePaymentLines)
      .values(b.lines.map((l, position) => ({ companyId, paymentId, accountId: l.accountId, amount: l.amount, memo: l.memo || null, position })));
  }

  private async nextNumber(tx: Tx, a: CompanyActor): Promise<number> {
    const b = await this.books.lock(tx, a.companyId);
    await tx.update(financeBooks).set({ nextPaymentNumber: b.nextPaymentNumber + 1 }).where(eq(financeBooks.companyId, a.companyId));
    return b.nextPaymentNumber;
  }

  private content(b: PaymentInput, how: Awaited<ReturnType<PaymentsService['check']>>) {
    return {
      payee: b.payee,
      memo: b.memo,
      ...how,
      alreadyPaid: b.alreadyPaid,
      dueDate: b.dueDate || null,
      supplierId: b.supplier?.id ?? null,
      heldKind: b.supplier?.held?.kind ?? null,
      settleBy: b.staff?.settleBy ?? null,
      staffEmployeeId: b.staff?.employeeId ?? null,
      teamUserId: b.team?.id ?? null,
    };
  }

  async create(a: CompanyActor, input: PaymentInput): Promise<{ id: string; number: number }> {
    const p = await asRefusal(
      () =>
        this.db.transaction(async (tx) => {
          const number = await this.nextNumber(tx, a);
          const b = await this.fill(tx, a.companyId, input);
          const how = await this.check(tx, a.companyId, b);
          if (b.regular) await this.regulars.take(tx, a.companyId, b.regular);
          const [row] = await tx.insert(financePayments).values({ companyId: a.companyId, number, ...this.content(b, how), regularId: b.regular?.id ?? null, regularDue: b.regular?.due ?? null, advanceId: b.advanceId ?? null, preparedBy: a.userId }).returning();
          await this.writeLines(tx, a.companyId, row.id, b);
          await this.settle(tx, a.companyId, row.id, b);
          return row;
        }),
      CHEQUE_CLASHES,
    );
    await this.askApproval(a, p);
    return { id: p.id, number: p.number };
  }

  private async lock(tx: Tx, a: CompanyActor, id: string): Promise<Payment> {
    const [p] = await tx
      .select()
      .from(financePayments)
      .where(and(eq(financePayments.id, id), eq(financePayments.companyId, a.companyId)))
      .for('update');
    if (!p) throw new NotFoundException('Payment not found');
    return p;
  }

  /** Any change sends it back for approval, whatever was decided before. */
  async update(a: CompanyActor, id: string, input: PaymentInput) {
    const p = await asRefusal(() =>
      this.db.transaction(async (tx) => {
        const was = await this.lock(tx, a, id);
        if (was.payrollRunId) refuse('PAYROLL_STATE');
        if (was.kind !== 'PAYMENT' || was.status === 'PAID' || was.status === 'CANCELLED') refuse('PAYMENT_STATE');
        const b = await this.fill(tx, a.companyId, { ...input, advanceId: was.advanceId });
        const how = await this.check(tx, a.companyId, b);
        const [row] = await tx
          .update(financePayments)
          .set({ ...this.content(b, how), preparedBy: a.userId, status: 'PENDING', version: was.version + 1 })
          .where(eq(financePayments.id, id))
          .returning();
        await tx.delete(financePaymentLines).where(eq(financePaymentLines.paymentId, id));
        await this.writeLines(tx, a.companyId, id, b);
        await this.settle(tx, a.companyId, id, b);
        return row;
      }),
      CHEQUE_CLASHES,
    );
    await this.askApproval(a, p);
    return { ok: true };
  }

  async cancel(a: CompanyActor, id: string) {
    await this.db.transaction(async (tx) => {
      const p = await this.lock(tx, a, id);
      if (p.payrollRunId) refuse('PAYROLL_STATE');
      if (p.status === 'PAID' || p.status === 'CANCELLED') refuse('PAYMENT_STATE');
      await tx.update(financePayments).set({ status: 'CANCELLED' }).where(eq(financePayments.id, id));
      if (p.regularId) await this.regulars.giveBack(tx, p.regularId, p.regularDue!);
    });
    return { ok: true };
  }

  async askReversal(a: CompanyActor, entryId: string, reason: string): Promise<{ id: string; number: number }> {
    const p = await asRefusal(
      () =>
        this.db.transaction(async (tx) => {
          const number = await this.nextNumber(tx, a);
          const [e] = await tx.select().from(financeEntries).where(and(eq(financeEntries.id, entryId), eq(financeEntries.companyId, a.companyId)));
          if (!e) throw new NotFoundException('Entry not found');
          if (e.status !== 'POSTED' || e.source === 'REVERSAL') refuse('REVERSAL');
          const [undo] = await tx.select({ id: financeEntries.id }).from(financeEntries).where(eq(financeEntries.reversesEntryId, entryId));
          if (undo) refuse('REVERSED');
          if (e.chequeId) refuse('NEEDS_CHEQUE');
          const [m] = await tx
            .select({
              out: sql<string>`coalesce(sum(${financeLines.amount}) filter (where ${financeAccounts.moneyKind} is not null and ${financeLines.amount} > 0), 0)`,
              onlyCash: sql<boolean>`bool_and(${financeAccounts.moneyKind} is not distinct from 'CASH')`,
            })
            .from(financeLines)
            .innerJoin(financeAccounts, eq(financeAccounts.id, financeLines.accountId))
            .where(eq(financeLines.entryId, entryId));
          if (!Number(m.out) || m.onlyCash || e.source === 'OPENING') refuse('NOT_MONEY_OUT');
          const [row] = await tx
            .insert(financePayments)
            .values({ companyId: a.companyId, number, kind: 'REVERSAL', payee: e.memo, memo: reason, amount: Number(m.out), reversesEntryId: entryId, preparedBy: a.userId })
            .returning();
          return row;
        }),
      { finance_payments_reversal_uq: 'ALREADY_ASKED' },
    );
    await this.askApproval(a, p);
    return { id: p.id, number: p.number };
  }

  // ---------- deciding ----------

  /** Approve or reject several at once: all of them, or none if one changed meanwhile. */
  async decide(a: CompanyActor, b: { items: Array<{ id: string; version: number }>; decision: 'APPROVED' | 'REJECTED'; reason?: string | null }) {
    const done = await asRefusal(() =>
      this.db.transaction(async (tx) => {
        const { standingInFor } = await this.approver.assertCanDecide(tx, a);
        const out: Payment[] = [];
        // In id order, so two people deciding on overlapping lists can't block each other.
        for (const item of [...new Map(b.items.map((i) => [i.id, i])).values()].sort((x, y) => x.id.localeCompare(y.id))) {
          const p = await this.lock(tx, a, item.id);
          if (p.payrollRunId) refuse('PAYROLL_STATE');
          if (p.version !== item.version) refuse('PAYMENT_CHANGED');
          // An approval can still be withdrawn until the money is paid.
          if (p.status !== 'PENDING' && !(p.status === 'APPROVED' && b.decision === 'REJECTED')) refuse('PAYMENT_STATE');
          if (b.decision === 'APPROVED' && (await this.goesTo(tx, p)) === a.userId) refuse('OWN_PAYOUT');
          const lines = await tx.select().from(financePaymentLines).where(eq(financePaymentLines.paymentId, p.id)).orderBy(asc(financePaymentLines.position));
          const shares = await tx.select({ entryId: teamPayouts.entryId, amount: teamPayouts.amount }).from(teamPayouts).where(eq(teamPayouts.paymentId, p.id));
          const settles = await tx.select({ invoiceId: financeSettlements.invoiceId, amount: financeSettlements.amount }).from(financeSettlements).where(eq(financeSettlements.paymentId, p.id));
          await tx.insert(financeApprovals).values({
            companyId: a.companyId,
            paymentId: p.id,
            version: p.version,
            decision: b.decision,
            reason: b.reason || null,
            decidedBy: a.userId,
            standingInFor,
            snapshot: { ...p, lines: lines.map((l) => ({ accountId: l.accountId, amount: l.amount, memo: l.memo })), invoices: settles, shares },
          });
          await tx.update(financePayments).set({ status: b.decision }).where(eq(financePayments.id, p.id));
          out.push(p);
        }
        return out;
      }),
    );
    for (const p of done) await this.tellPreparer(a, p, b.decision, b.reason ?? null);
    return { ok: true };
  }

  /** The person whose pocket the money goes to: commission, an advance or staff cash. */
  private async goesTo(tx: Tx, p: Payment): Promise<string | null> {
    if (p.teamUserId) return p.teamUserId;
    const [e] = p.advanceId
      ? await tx.select({ userId: employees.userId }).from(employeeAdvances).innerJoin(employees, eq(employees.id, employeeAdvances.employeeId)).where(eq(employeeAdvances.id, p.advanceId))
      : p.staffEmployeeId
        ? await tx.select({ userId: employees.userId }).from(employees).where(eq(employees.id, p.staffEmployeeId))
        : [];
    return e?.userId ?? null;
  }

  // ---------- salaries ----------

  /**
   * The payments of a payroll, one by bank and one in cash. The CEO approved the payslips behind them, so they are approved
   * as they are made, in the same step that books the payroll.
   */
  async paySalaries(tx: Tx, a: CompanyActor, r: { runId: string; preparedBy: string; payee: string; memo: string; standingInFor: string | null; parts: Array<{ method: PayMethod; accountId: string; amount: number }> }) {
    const due = await this.books.accountFor(tx, a.companyId, 'SALARIES_DUE');
    for (const x of r.parts) {
      const number = await this.nextNumber(tx, a);
      const [p] = await tx
        .insert(financePayments)
        .values({ companyId: a.companyId, number, payee: r.payee, memo: r.memo, moneyAccountId: x.accountId, amount: x.amount, payrollRunId: r.runId, payMethod: x.method, preparedBy: r.preparedBy })
        .returning();
      const line = { accountId: due, amount: x.amount, memo: r.memo };
      await tx.insert(financePaymentLines).values({ companyId: a.companyId, paymentId: p.id, ...line, position: 0 });
      await tx.insert(financeApprovals).values({ companyId: a.companyId, paymentId: p.id, version: p.version, decision: 'APPROVED', decidedBy: a.userId, standingInFor: r.standingInFor, snapshot: { ...p, lines: [line], invoices: [], shares: [] } });
      await tx.update(financePayments).set({ status: 'APPROVED' }).where(eq(financePayments.id, p.id));
    }
  }

  /** The payroll is taken back before anyone was paid. */
  async dropSalaries(tx: Tx, runId: string) {
    const rows = await tx.select().from(financePayments).where(and(eq(financePayments.payrollRunId, runId), ne(financePayments.status, 'CANCELLED'))).for('update');
    for (const p of rows) {
      if (p.status !== 'PAID') continue;
      // One that was undone gave the money back, so the payroll can start again.
      const { rows: x } = await tx.execute(sql`select finance_payment_live(${p.id}) as live`);
      if (x[0].live) refuse('PAYROLL_PAID');
    }
    for (const p of rows.filter((x) => x.status !== 'PAID')) await tx.update(financePayments).set({ status: 'CANCELLED' }).where(eq(financePayments.id, p.id));
  }

  // ---------- paying ----------

  /** The money has left: book it, dated the day it was paid. */
  async markPaid(a: CompanyActor, id: string, b: { date: string; reference?: string | null }): Promise<{ entryId: string; number: number }> {
    if (b.date > businessDay()) refuse('PAID_FUTURE');
    return asRefusal(
      () =>
        this.db.transaction(async (tx) => {
          // The books first, then the payment: the same order as posting.
          await this.books.lock(tx, a.companyId);
          const p = await this.lock(tx, a, id);
          if (p.status !== 'APPROVED') refuse('PAYMENT_STATE');
          if (!p.alreadyPaid && p.kind === 'PAYMENT') {
            const [ok] = await tx
              .select({ at: financeApprovals.createdAt })
              .from(financeApprovals)
              .where(and(eq(financeApprovals.paymentId, id), eq(financeApprovals.version, p.version)))
              .orderBy(desc(financeApprovals.id))
              .limit(1);
            if (ok && b.date < businessDay(ok.at)) refuse('PAID_BEFORE');
          }
          await tx.update(financePayments).set({ reference: b.reference || null }).where(eq(financePayments.id, id));
          let e: { id: string; number: number };
          if (p.kind === 'REVERSAL') e = await this.entries.reverseIn(tx, a, p.reversesEntryId!, { date: b.date, reason: p.memo, paymentId: id });
          else {
            const lines = await tx.select().from(financePaymentLines).where(eq(financePaymentLines.paymentId, id)).orderBy(asc(financePaymentLines.position));
            if (!p.teamUserId) await this.payouts.assertExtra(tx, a.companyId, lines);
            e = await this.entries.bookPayment(tx, a, {
              id,
              date: b.date,
              memo: `${p.payee}: ${p.memo}`,
              lines: [...lines.map((l) => ({ accountId: l.accountId, amount: l.amount, memo: l.memo })), { accountId: p.moneyAccountId!, amount: -p.amount, memo: b.reference || null }],
            });
          }
          return { entryId: e.id, number: e.number };
        }),
      { finance_entries_reverses_uq: 'REVERSED', ...CHEQUE_CLASHES },
    );
  }

  // ---------- alerts ----------

  private words(p: Payment) {
    return { paymentId: p.id, number: p.number, payee: p.payee, amount: p.amount, memo: p.memo };
  }

  /** The approver left, or was never named: only the CEO can name one, and until then nothing can be paid. */
  private async nobodyApproves(a: CompanyActor, p: Payment) {
    await this.notify.send(await this.org.ceoIds(), {
      companyId: a.companyId,
      type: 'APPROVER_MISSING',
      title: 'Nobody can approve payments',
      body: `A payment to ${p.payee} is waiting. Choose who approves payments.`,
      data: { paymentId: p.id, payee: p.payee, amount: p.amount },
    });
  }

  private async askApproval(a: CompanyActor, p: Payment) {
    const { approver, standIn } = await this.approver.acting(this.db, a.companyId);
    const people = [approver?.id, standIn?.id].filter((x): x is string => !!x);
    if (!people.length) return this.nobodyApproves(a, p);
    const waiting = await this.db
      .select({ userId: notifications.userId })
      .from(notifications)
      .where(
        and(
          inArray(notifications.userId, people),
          eq(notifications.companyId, a.companyId),
          eq(notifications.type, 'PAYMENT_TO_APPROVE'),
          isNull(notifications.readAt),
          gt(notifications.createdAt, minutesFromNow(-QUIET_MINUTES)),
        ),
      );
    const told = new Set(waiting.map((w) => w.userId));
    await this.notify.send(
      people.filter((u) => !told.has(u)),
      {
        companyId: a.companyId,
        type: 'PAYMENT_TO_APPROVE',
        title: `Approve EGP ${fmtEgp(p.amount)}?`,
        body: `${p.payee}: ${p.memo}`,
        data: this.words(p),
      },
    );
  }

  private tellPreparer(a: CompanyActor, p: Payment, decision: 'APPROVED' | 'REJECTED', reason: string | null) {
    const ok = decision === 'APPROVED';
    return this.notify.send([p.preparedBy], {
      companyId: a.companyId,
      type: ok ? 'PAYMENT_APPROVED' : 'PAYMENT_REJECTED',
      title: `Payment ${p.number} ${ok ? 'approved' : 'rejected'}`,
      body: `${p.payee}, EGP ${fmtEgp(p.amount)}${reason ? `: ${reason}` : ''}`,
      data: { ...this.words(p), reason: reason ?? '', by: a.name },
    });
  }
}

const CHEQUE_CLASHES = { finance_cheques_out_uq: 'CHEQUE_TAKEN', finance_payments_cheque_uq: 'CHEQUE_TAKEN', finance_payments_pass_uq: 'CHEQUE_PASSING', finance_payments_regular_uq: 'REGULAR_DONE' } as const;

type Row = Omit<PaymentItem, 'cheque' | 'createdAt' | 'moneyAccount' | 'decision'> & {
  createdAt: Date;
  accountId: string | null;
  accountCode: string | null;
  accountNameEn: string | null;
  accountNameAr: string | null;
  reversesEntryId: string | null;
  chequeNumber: string | null;
  drawnOn: AccountName | null;
  passed: { id: string; number: string; bank: string; party: string; dueDate: string } | null;
  givenId: string | null;
};

function toItem(r: Row, decision: PaymentDecision | null): PaymentItem {
  return {
    id: r.id,
    number: r.number,
    kind: r.kind,
    status: r.status,
    version: r.version,
    payee: r.payee,
    memo: r.memo,
    amount: r.amount,
    alreadyPaid: r.alreadyPaid,
    dueDate: r.dueDate,
    moneyAccount: r.accountId ? { id: r.accountId, code: r.accountCode!, nameEn: r.accountNameEn!, nameAr: r.accountNameAr! } : null,
    preparedByName: r.preparedByName,
    createdAt: r.createdAt.toISOString(),
    paidOn: r.paidOn,
    reference: r.reference,
    cheque: r.chequeNumber
      ? { number: r.chequeNumber, bankAccount: r.drawnOn, passes: null, chequeId: r.givenId }
      : r.passed
        ? { number: r.passed.number, bankAccount: null, passes: { id: r.passed.id, bank: r.passed.bank, party: r.passed.party, dueDate: r.passed.dueDate }, chequeId: null }
        : null,
    decision,
    unusual: r.unusual,
  };
}

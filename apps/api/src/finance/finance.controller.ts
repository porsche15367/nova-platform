import { Body, Controller, Delete, ForbiddenException, Get, Param, ParseUUIDPipe, Patch, Post, Put, Query, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { CHEQUE_DIRECTIONS, CHEQUE_STATUSES, ENTRY_STATUSES, MAX_PIASTERS, PAYMENT_STATUSES, SUPPLIER_TAX_KINDS } from '@nova/shared';
import { hasRole } from '../auth/actor';
import { CurrentActor, Roles, type CompanyActor } from '../auth/decorators';
import { pageQuery } from '../common/page';
import { ZodPipe } from '../common/zod.pipe';
import { AccountsService } from './accounts.service';
import { BooksService } from './books.service';
import { EntriesService } from './entries.service';
import { ApproverService } from './approver.service';
import { BankService } from './bank.service';
import { ChequesService } from './cheques.service';
import { FinanceGuard } from './finance.guard';
import { SummaryService } from './summary.service';
import { PaymentsService } from './payments.service';

export const month = z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/);
export const day = z.iso.date().refine((d) => d >= '2000-01-01' && d <= '2099-12-31');
const name = z.string().trim().min(2).max(120);
const code = z.string().regex(/^\d{2,12}$/);
const amount = z.number().int().min(-MAX_PIASTERS).max(MAX_PIASTERS).refine((n) => n !== 0);
export const positive = z.number().int().min(1).max(MAX_PIASTERS);
const reason = z.string().trim().min(3).max(300);

const accountSchema = z.object({ parentId: z.uuid(), code: code.optional(), nameEn: name, nameAr: name, isLeaf: z.boolean() });
const accountPatch = z.object({ nameEn: name.optional(), nameAr: name.optional(), code: code.optional(), active: z.boolean().optional() });
const entrySchema = z.object({
  date: day,
  memo: z.string().trim().min(2).max(300),
  opening: z.boolean().optional(),
  lines: z.array(z.object({ accountId: z.uuid(), amount, memo: z.string().trim().max(300).nullish() })).min(1).max(200),
});
const range = z.object({ from: month, to: month }).refine((r) => r.from <= r.to, { message: 'The first month is after the last' });
const statementSchema = z.object({ from: month, to: month, page: z.coerce.number().int().min(1).max(10_000).optional() }).refine((r) => r.from <= r.to, { message: 'The first month is after the last' });
const entriesQuery = z.object({ status: z.enum(ENTRY_STATUSES).optional(), q: z.string().max(80).optional(), accountId: z.uuid().optional(), ...pageQuery });

const chequeNumber = z.string().trim().min(1).max(40);

const paymentSchema = z.object({
  payee: z.string().trim().min(2).max(160),
  memo: z.string().trim().min(2).max(300),
  moneyAccountId: z.uuid().nullable(),
  chequeNumber: chequeNumber.nullish(),
  passChequeId: z.uuid().nullish(),
  alreadyPaid: z.boolean(),
  dueDate: day.nullish(),
  supplier: z
    .object({
      id: z.uuid(),
      invoices: z.array(z.object({ id: z.uuid(), amount: positive })).max(99).refine((l) => new Set(l.map((i) => i.id)).size === l.length),
      ahead: z.number().int().min(0).max(MAX_PIASTERS),
      held: z.object({ kind: z.enum(SUPPLIER_TAX_KINDS), amount: positive }).nullish(),
    })
    .nullish(),
  regular: z.object({ id: z.uuid(), due: day }).nullish(),
  staff: z.object({ amount: positive, settleBy: day, employeeId: z.uuid().nullish() }).nullish(),
  team: z
    .object({ id: z.uuid(), shares: z.array(z.object({ id: z.uuid(), amount: positive })).min(1).max(100).refine((l) => new Set(l.map((s) => s.id)).size === l.length) })
    .nullish(),
  lines: z.array(z.object({ accountId: z.uuid(), amount: positive, memo: z.string().trim().max(300).nullish() })).max(100),
});
const paymentsQuery = z.object({ status: z.enum(PAYMENT_STATUSES).optional(), q: z.string().max(80).optional(), ...pageQuery });
const decideSchema = z
  .object({
    items: z.array(z.object({ id: z.uuid(), version: z.number().int().min(1) })).min(1).max(100),
    decision: z.enum(['APPROVED', 'REJECTED']),
    reason: reason.nullish(),
  })
  .refine((d) => d.decision === 'APPROVED' || !!d.reason, { message: 'Say why it is rejected' });
const paidSchema = z.object({ date: day, reference: z.string().trim().max(120).nullish() });
const chequeSchema = z.object({
  direction: z.enum(CHEQUE_DIRECTIONS),
  opening: z.boolean(),
  number: chequeNumber,
  bank: z.string().trim().max(80),
  party: z.string().trim().min(2).max(160),
  amount: z.number().int().min(1).max(MAX_PIASTERS),
  dueDate: day,
  date: day.nullish(),
  fromAccountId: z.uuid(),
  bankAccountId: z.uuid().nullish(),
});
const monthQuery = z.object({ month });
const ids = z.array(z.uuid()).max(200);
const bankRows = z.object({ rows: z.array(z.object({ date: day, description: z.string().trim().max(300), amount })).min(1).max(3000) });
const chequesQuery = z.object({ direction: z.enum(CHEQUE_DIRECTIONS).optional(), status: z.enum(CHEQUE_STATUSES).optional(), q: z.string().max(80).optional(), ...pageQuery });
const handoverSchema = z.object({ toUserId: z.uuid(), from: day, until: day });

/** The CEO and the GM read everything here. Only the accountant writes, so the person who approves money isn't the one who books it. */
export function writer(a: CompanyActor): CompanyActor {
  if (!hasRole(a, 'FINANCE')) throw new ForbiddenException('Only the accountant can change the books');
  return a;
}

@Controller('finance')
@UseGuards(FinanceGuard)
@Roles('FINANCE', 'GM')
export class FinanceController {
  constructor(
    private readonly books: BooksService,
    private readonly accounts: AccountsService,
    private readonly entries: EntriesService,
    private readonly payments: PaymentsService,
    private readonly approver: ApproverService,
    private readonly cheques: ChequesService,
    private readonly bank: BankService,
    private readonly summary: SummaryService,
  ) {}

  @Get('books')
  getBooks(@CurrentActor() a: CompanyActor) {
    return this.books.get(a);
  }

  @Put('books')
  start(@CurrentActor() a: CompanyActor, @Body(new ZodPipe(z.object({ startMonth: month }))) b: { startMonth: string }) {
    return this.books.start(writer(a), b.startMonth);
  }

  @Get('accounts')
  tree(@CurrentActor() a: CompanyActor) {
    return this.accounts.list(a);
  }

  @Post('accounts')
  addAccount(@CurrentActor() a: CompanyActor, @Body(new ZodPipe(accountSchema)) b: z.infer<typeof accountSchema>) {
    return this.accounts.create(writer(a), b);
  }

  @Patch('accounts/:id')
  changeAccount(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(accountPatch)) b: z.infer<typeof accountPatch>) {
    return this.accounts.update(writer(a), id, b);
  }

  @Delete('accounts/:id')
  removeAccount(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string) {
    return this.accounts.remove(writer(a), id);
  }

  @Get('accounts/:id/statement')
  statement(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string, @Query(new ZodPipe(statementSchema)) q: z.infer<typeof statementSchema>) {
    return this.accounts.statement(a, id, q);
  }

  @Get('trial-balance')
  trialBalance(@CurrentActor() a: CompanyActor, @Query(new ZodPipe(range)) q: z.infer<typeof range>) {
    return this.accounts.trialBalance(a, q);
  }

  @Get('entries')
  listEntries(@CurrentActor() a: CompanyActor, @Query(new ZodPipe(entriesQuery)) q: z.infer<typeof entriesQuery>) {
    return this.entries.list(a, q);
  }

  @Get('entries/:id')
  entry(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string) {
    return this.entries.get(a, id);
  }

  @Post('entries')
  createEntry(@CurrentActor() a: CompanyActor, @Body(new ZodPipe(entrySchema)) b: z.infer<typeof entrySchema>) {
    return this.entries.create(writer(a), b);
  }

  @Put('entries/:id')
  updateEntry(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(entrySchema)) b: z.infer<typeof entrySchema>) {
    return this.entries.update(writer(a), id, b);
  }

  @Delete('entries/:id')
  removeEntry(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string) {
    return this.entries.remove(writer(a), id);
  }

  @Post('entries/:id/post')
  postEntry(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string) {
    return this.entries.post(writer(a), id);
  }

  @Post('entries/:id/reverse')
  reverseEntry(
    @CurrentActor() a: CompanyActor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(z.object({ date: day, reason }))) b: { date: string; reason: string },
  ) {
    return this.entries.reverse(writer(a), id, b);
  }

  @Get('months')
  months(@CurrentActor() a: CompanyActor) {
    return this.books.months(a);
  }

  @Post('months/:month/lock')
  lockMonth(@CurrentActor() a: CompanyActor, @Param('month', new ZodPipe(month)) m: string) {
    return this.books.lockMonth(writer(a), m);
  }

  @Post('months/:month/reopen')
  reopenMonth(@CurrentActor() a: CompanyActor, @Param('month', new ZodPipe(month)) m: string, @Body(new ZodPipe(z.object({ reason }))) b: { reason: string }) {
    return this.books.reopenMonth(writer(a), m, b.reason);
  }

  // ---------- payments ----------
  // Deciding and handing over are checked by person inside the services, not by role.

  @Get('approver')
  getApprover(@CurrentActor() a: CompanyActor) {
    return this.approver.state(a);
  }

  @Put('approver')
  setApprover(@CurrentActor() a: CompanyActor, @Body(new ZodPipe(z.object({ userId: z.uuid() }))) b: { userId: string }) {
    return this.approver.set(a, b.userId);
  }

  @Post('approver/handover')
  handOver(@CurrentActor() a: CompanyActor, @Body(new ZodPipe(handoverSchema)) b: z.infer<typeof handoverSchema>) {
    return this.approver.handOver(a, b);
  }

  @Delete('approver/handover')
  takeBack(@CurrentActor() a: CompanyActor) {
    return this.approver.takeBack(a);
  }

  @Get('payments')
  listPayments(@CurrentActor() a: CompanyActor, @Query(new ZodPipe(paymentsQuery)) q: z.infer<typeof paymentsQuery>) {
    return this.payments.list(a, q);
  }

  @Get('payments/:id')
  payment(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string) {
    return this.payments.get(a, id);
  }

  @Post('payments')
  createPayment(@CurrentActor() a: CompanyActor, @Body(new ZodPipe(paymentSchema)) b: z.infer<typeof paymentSchema>) {
    return this.payments.create(writer(a), b);
  }

  @Post('payments/decide')
  decide(@CurrentActor() a: CompanyActor, @Body(new ZodPipe(decideSchema)) b: z.infer<typeof decideSchema>) {
    return this.payments.decide(a, b);
  }

  @Put('payments/:id')
  updatePayment(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(paymentSchema)) b: z.infer<typeof paymentSchema>) {
    return this.payments.update(writer(a), id, b);
  }

  @Post('payments/:id/cancel')
  cancelPayment(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string) {
    return this.payments.cancel(writer(a), id);
  }

  @Post('payments/:id/paid')
  markPaid(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(paidSchema)) b: z.infer<typeof paidSchema>) {
    return this.payments.markPaid(writer(a), id, b);
  }

  /** Undoing an entry that brought money in takes it back out, so it goes through the approver. */
  @Post('entries/:id/ask-reversal')
  askReversal(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(z.object({ reason }))) b: { reason: string }) {
    return this.payments.askReversal(writer(a), id, b.reason);
  }

  // ---------- cheques ----------
  // Nova's own cheques start as payments, so the approver sees them first.

  @Get('cheques')
  listCheques(@CurrentActor() a: CompanyActor, @Query(new ZodPipe(chequesQuery)) q: z.infer<typeof chequesQuery>) {
    return this.cheques.list(a, q);
  }

  @Get('cheques/summary')
  chequeSummary(@CurrentActor() a: CompanyActor) {
    return this.cheques.summary(a);
  }

  @Get('cheques/:id')
  cheque(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string) {
    return this.cheques.get(a, id);
  }

  @Post('cheques')
  addCheque(@CurrentActor() a: CompanyActor, @Body(new ZodPipe(chequeSchema)) b: z.infer<typeof chequeSchema>) {
    return this.cheques.add(writer(a), b);
  }

  @Post('cheques/:id/clear')
  clearCheque(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(z.object({ date: day, bankAccountId: z.uuid().nullish() }))) b: { date: string; bankAccountId?: string | null }) {
    return this.cheques.clear(writer(a), id, b);
  }

  @Post('cheques/:id/bounce')
  bounceCheque(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(z.object({ date: day, reason }))) b: { date: string; reason: string }) {
    return this.cheques.bounce(writer(a), id, b);
  }

  @Post('cheques/:id/undo')
  undoCheque(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(z.object({ reason }))) b: { reason: string }) {
    return this.cheques.undo(writer(a), id, b.reason);
  }

  @Post('cheques/:id/remind')
  remindCheque(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(z.object({ at: z.iso.datetime(), reason }))) b: { at: string; reason: string }) {
    return this.cheques.remind(writer(a), id, b);
  }

  // ---------- bank and summary ----------

  @Get('summary')
  monthSummary(@CurrentActor() a: CompanyActor, @Query(new ZodPipe(monthQuery)) q: { month: string }) {
    return this.summary.get(a, q.month);
  }

  @Get('bank')
  bankChecks(@CurrentActor() a: CompanyActor, @Query(new ZodPipe(monthQuery)) q: { month: string }) {
    return this.bank.checks(a, q.month);
  }

  @Get('bank/:account')
  bankCheck(@CurrentActor() a: CompanyActor, @Param('account', ParseUUIDPipe) id: string, @Query(new ZodPipe(monthQuery)) q: { month: string }) {
    return this.bank.get(a, id, q.month);
  }

  @Put('bank/:account/closing')
  bankClosing(@CurrentActor() a: CompanyActor, @Param('account', ParseUUIDPipe) id: string, @Body(new ZodPipe(z.object({ month, closing: z.number().int().min(-MAX_PIASTERS).max(MAX_PIASTERS) }))) b: { month: string; closing: number }) {
    return this.bank.setClosing(writer(a), id, b.month, b.closing);
  }

  @Put('bank/:account/cash-box')
  cashBox(@CurrentActor() a: CompanyActor, @Param('account', ParseUUIDPipe) id: string, @Body(new ZodPipe(z.object({ cashBox: z.boolean() }))) b: { cashBox: boolean }) {
    return this.bank.setCashBox(writer(a), id, b.cashBox);
  }

  @Post('bank/:account/lines')
  bankLines(@CurrentActor() a: CompanyActor, @Param('account', ParseUUIDPipe) id: string, @Body(new ZodPipe(bankRows)) b: z.infer<typeof bankRows>) {
    return this.bank.addLines(writer(a), id, b.rows);
  }

  @Delete('bank/lines/:id')
  removeBankLine(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string) {
    return this.bank.removeLine(writer(a), id);
  }

  @Post('bank/:account/match')
  matchBank(@CurrentActor() a: CompanyActor, @Param('account', ParseUUIDPipe) id: string, @Body(new ZodPipe(z.object({ bankIds: ids, lineIds: ids }))) b: { bankIds: string[]; lineIds: string[] }) {
    return this.bank.match(writer(a), id, b);
  }

  @Post('bank/:account/seen')
  seenAtBank(@CurrentActor() a: CompanyActor, @Param('account', ParseUUIDPipe) id: string, @Body(new ZodPipe(z.object({ lineIds: ids.min(1) }))) b: { lineIds: string[] }) {
    return this.bank.seen(writer(a), id, b.lineIds);
  }

  @Post('bank/:account/rematch')
  rematchBank(@CurrentActor() a: CompanyActor, @Param('account', ParseUUIDPipe) id: string) {
    return this.bank.rematch(writer(a), id);
  }

  @Post('bank/matches/:id/undo')
  unmatchBank(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string) {
    return this.bank.unmatch(writer(a), id);
  }

  @Post('bank/:account/finish')
  finishBank(@CurrentActor() a: CompanyActor, @Param('account', ParseUUIDPipe) id: string, @Body(new ZodPipe(monthQuery)) b: { month: string }) {
    return this.bank.finish(writer(a), id, b.month);
  }

  @Post('bank/:account/reopen')
  reopenBank(@CurrentActor() a: CompanyActor, @Param('account', ParseUUIDPipe) id: string, @Body(new ZodPipe(monthQuery)) b: { month: string }) {
    return this.bank.reopen(writer(a), id, b.month);
  }

  @Get('history')
  history(@CurrentActor() a: CompanyActor, @Query(new ZodPipe(z.object(pageQuery))) q: { limit?: number; cursor?: string }) {
    return this.books.events(a, q);
  }
}

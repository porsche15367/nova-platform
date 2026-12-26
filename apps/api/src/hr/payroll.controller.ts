import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Put, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { ADVANCE_MONTHS_MAX, EXTRA_KINDS, MAX_PIASTERS, type OwnPay } from '@nova/shared';
import { CurrentActor, Roles, type CompanyActor } from '../auth/decorators';
import { ZodPipe } from '../common/zod.pipe';
import { FinanceGuard } from '../finance/finance.guard';
import { AdvancesService } from './advances.service';
import { CommissionApprovalsService } from './commission-approvals.service';
import { EmployeesService } from './employees.service';
import { HrGuard } from './hr.guard';
import { PayrollOwnService } from './payroll-own.service';
import { PayrollService } from './payroll.service';

const money = z.number().int().min(1).max(MAX_PIASTERS);
const reason = z.string().trim().min(2).max(300);
const note = z.string().trim().max(300).transform((s) => s || null).nullish();
const monthPipe = new ZodPipe(z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use YYYY-MM'));
const rate = z.number().int().min(0).max(10_000);
const setupSchema = z.object({
  firstMonth: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use YYYY-MM'),
  payDay: z.number().int().min(1).max(31),
  bankAccountId: z.uuid().nullable(),
  cashAccountId: z.uuid().nullable(),
  freeMinutes: z.number().int().min(0).max(10_000).nullable(),
  tax: z.boolean(),
  insurance: z.boolean(),
  law: z.object({ min: money, max: money, employee: rate, employer: rate }).refine((l) => l.min <= l.max, 'The lowest is above the highest').nullable(),
});
const extraSchema = z.object({ employeeId: z.uuid(), kind: z.enum(EXTRA_KINDS), amount: money, reason });
const net = z.number().int().min(0);
const sendSchema = z.object({ net, leaveOut: z.boolean().optional() });
const decideSchema = z.object({ approve: z.boolean(), net, note }).refine((b) => b.approve || b.note, 'Write why');
const months = z.number().int().min(1).max(ADVANCE_MONTHS_MAX);
const approveSchema = z.object({ items: z.array(z.object({ entryId: z.uuid(), userId: z.uuid(), amount: money })).min(1).max(200) });

/** The month's salaries. HR and the accountant prepare them. Whoever approves payments reads and decides, whatever their role. */
@Controller('hr/payroll')
@UseGuards(HrGuard, FinanceGuard)
@Roles('HR', 'FINANCE')
export class PayrollController {
  constructor(
    private readonly payroll: PayrollService,
    private readonly commission: CommissionApprovalsService,
    private readonly advances: AdvancesService,
  ) {}

  @Get('setup')
  setup(@CurrentActor() a: CompanyActor) {
    return this.payroll.setup(a);
  }

  @Put('setup')
  save(@CurrentActor() a: CompanyActor, @Body(new ZodPipe(setupSchema)) b: z.infer<typeof setupSchema>) {
    return this.payroll.saveSetup(a, b);
  }

  @Roles('GM', 'FINANCE')
  @Get('commission')
  waiting(@CurrentActor() a: CompanyActor) {
    return this.commission.list(a);
  }

  @Roles('GM')
  @Post('commission')
  approve(@CurrentActor() a: CompanyActor, @Body(new ZodPipe(approveSchema)) b: z.infer<typeof approveSchema>) {
    return this.commission.approve(a, b.items);
  }

  @Roles('GM')
  @Delete('commission/:id')
  withdraw(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string) {
    return this.commission.withdraw(a, id);
  }

  @Get('advances')
  asked(@CurrentActor() a: CompanyActor) {
    return this.advances.list(a);
  }

  @Roles('HR')
  @Post('advances/:id/decide')
  answer(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(z.object({ approve: z.boolean(), months: months.optional(), note }))) b: { approve: boolean; months?: number; note?: string | null }) {
    return this.advances.decide(a, id, { ...b, note: b.note ?? null });
  }

  @Roles('HR')
  @Post('advances/:id/cancel')
  drop(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string) {
    return this.advances.cancel(a, id);
  }

  @Roles('FINANCE')
  @Post('advances/:id/pay')
  pay(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(z.object({ moneyAccountId: z.uuid(), memo: reason }))) b: { moneyAccountId: string; memo: string }) {
    return this.advances.pay(a, id, b);
  }

  @Roles('HR', 'FINANCE', 'GM')
  @Get()
  list(@CurrentActor() a: CompanyActor) {
    return this.payroll.months(a);
  }

  @Roles('HR', 'FINANCE', 'GM')
  @Get(':month')
  get(@CurrentActor() a: CompanyActor, @Param('month', monthPipe) month: string) {
    return this.payroll.get(a, month);
  }

  @Post(':month/extras')
  add(@CurrentActor() a: CompanyActor, @Param('month', monthPipe) month: string, @Body(new ZodPipe(extraSchema)) b: z.infer<typeof extraSchema>) {
    return this.payroll.addExtra(a, month, b);
  }

  @Delete(':month/extras/:id')
  remove(@CurrentActor() a: CompanyActor, @Param('month', monthPipe) month: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.payroll.removeExtra(a, month, id);
  }

  @Post(':month/send')
  send(@CurrentActor() a: CompanyActor, @Param('month', monthPipe) month: string, @Body(new ZodPipe(sendSchema)) b: z.infer<typeof sendSchema>) {
    return this.payroll.send(a, month, b);
  }

  @Roles('GM')
  @Post(':month/decide')
  decide(@CurrentActor() a: CompanyActor, @Param('month', monthPipe) month: string, @Body(new ZodPipe(decideSchema)) b: z.infer<typeof decideSchema>) {
    return this.payroll.decide(a, month, { ...b, note: b.note ?? null });
  }

  @Post(':month/take-back')
  takeBack(@CurrentActor() a: CompanyActor, @Param('month', monthPipe) month: string, @Body(new ZodPipe(z.object({ reason }))) b: { reason: string }) {
    return this.payroll.takeBack(a, month, b.reason);
  }
}

/** What people see of their own pay, and HR of an employee's. */
@Controller('hr')
@UseGuards(HrGuard)
export class OwnPayController {
  constructor(
    private readonly pay: PayrollOwnService,
    private readonly advances: AdvancesService,
    private readonly employees: EmployeesService,
  ) {}

  @Get('me/pay')
  async own(@CurrentActor() a: CompanyActor): Promise<OwnPay> {
    return this.pay.of(a.companyId, await this.employees.ownId(a));
  }

  @Post('me/advances')
  ask(@CurrentActor() a: CompanyActor, @Body(new ZodPipe(z.object({ amount: money, months, reason }))) b: { amount: number; months: number; reason: string }) {
    return this.advances.ask(a, b);
  }

  @Post('me/advances/:id/cancel')
  cancel(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string) {
    return this.advances.cancel(a, id);
  }

  @Roles('HR')
  @Get('employees/:id/pay')
  ofEmployee(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string): Promise<OwnPay> {
    return this.pay.of(a.companyId, id);
  }
}

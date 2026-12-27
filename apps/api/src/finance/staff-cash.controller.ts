import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { CurrentActor, Roles, type CompanyActor } from '../auth/decorators';
import { ZodPipe } from '../common/zod.pipe';
import { day, positive, writer } from './finance.controller';
import { FinanceGuard } from './finance.guard';
import { StaffCashService } from './staff-cash.service';

const settleSchema = z.object({
  date: day,
  lines: z.array(z.object({ accountId: z.uuid(), amount: positive, memo: z.string().trim().max(300).nullish() })).max(100),
  returned: z.object({ amount: positive, accountId: z.uuid() }).nullish(),
});
const remindSchema = z.object({ at: z.iso.datetime(), reason: z.string().trim().min(3).max(300) });

/** Cash people hold. Handing it over is a payment, so the approver sees it first. Who may settle one is decided per person (canSettle). */
@Controller('finance/staff-cash')
@UseGuards(FinanceGuard)
@Roles('FINANCE', 'GM')
export class StaffCashController {
  constructor(private readonly staff: StaffCashService) {}

  @Get()
  list(@CurrentActor() a: CompanyActor, @Query(new ZodPipe(z.object({ all: z.stringbool().optional(), q: z.string().max(80).optional() }))) q: { all?: boolean; q?: string }) {
    return this.staff.list(a, q);
  }

  @Get('summary')
  summary(@CurrentActor() a: CompanyActor) {
    return this.staff.summary(a);
  }

  @Get('people')
  people(@CurrentActor() a: CompanyActor) {
    return this.staff.people(writer(a));
  }

  @Get(':id')
  get(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string) {
    return this.staff.get(a, id);
  }

  @Post(':id/settle')
  settle(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(settleSchema)) b: z.infer<typeof settleSchema>) {
    return this.staff.settle(a, id, b);
  }

  @Post(':id/remind')
  remind(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(remindSchema)) b: z.infer<typeof remindSchema>) {
    return this.staff.remind(writer(a), id, b);
  }
}

import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Put, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { REGULAR_EVERY } from '@nova/shared';
import { CurrentActor, Roles, type CompanyActor } from '../auth/decorators';
import { ZodPipe } from '../common/zod.pipe';
import { day, positive, writer } from './finance.controller';
import { FinanceGuard } from './finance.guard';
import { RegularsService } from './regulars.service';

const regularSchema = z.object({
  payee: z.string().trim().min(2).max(160),
  memo: z.string().trim().min(2).max(300),
  moneyAccountId: z.uuid(),
  every: z.literal(REGULAR_EVERY),
  nextDue: day,
  lines: z.array(z.object({ accountId: z.uuid(), amount: positive, memo: z.string().trim().max(300).nullish() })).min(1).max(100),
});
const skipSchema = z.object({ due: day });
const activeSchema = z.object({ active: z.boolean() });

/** What the company pays again and again. Preparing one is an ordinary payment, so the approver still sees each. */
@Controller('finance/regular')
@UseGuards(FinanceGuard)
@Roles('FINANCE', 'GM')
export class RegularsController {
  constructor(private readonly regulars: RegularsService) {}

  @Get()
  list(@CurrentActor() a: CompanyActor) {
    return this.regulars.list(a);
  }

  @Get(':id')
  get(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string) {
    return this.regulars.get(a, id);
  }

  @Post()
  create(@CurrentActor() a: CompanyActor, @Body(new ZodPipe(regularSchema)) b: z.infer<typeof regularSchema>) {
    return this.regulars.create(writer(a), b);
  }

  @Put(':id')
  update(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(regularSchema)) b: z.infer<typeof regularSchema>) {
    return this.regulars.update(writer(a), id, b);
  }

  @Post(':id/skip')
  skip(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(skipSchema)) b: z.infer<typeof skipSchema>) {
    return this.regulars.skip(writer(a), id, b.due);
  }

  @Post(':id/active')
  active(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(activeSchema)) b: z.infer<typeof activeSchema>) {
    return this.regulars.setActive(writer(a), id, b.active);
  }
}

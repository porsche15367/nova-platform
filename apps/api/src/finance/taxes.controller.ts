import { Body, Controller, Get, Post, Query, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { TAX_KINDS } from '@nova/shared';
import { CurrentActor, Roles, type CompanyActor } from '../auth/decorators';
import { ZodPipe } from '../common/zod.pipe';
import { day, month, writer } from './finance.controller';
import { FinanceGuard } from './finance.guard';
import { TaxesService } from './taxes.service';
import { TaxReportService } from './tax-report.service';

const rateSchema = z.object({ kind: z.enum(TAX_KINDS), percent: z.number().int().min(0).max(10_000), startsOn: day, reason: z.string().trim().min(3).max(300) });

/** Tax rates, and what each month's return is filled from. The accountant enters them, and the CEO and the GM read them. */
@Controller('finance/taxes')
@UseGuards(FinanceGuard)
@Roles('FINANCE', 'GM')
export class TaxesController {
  constructor(
    private readonly taxes: TaxesService,
    private readonly report: TaxReportService,
  ) {}

  @Get()
  rates(@CurrentActor() a: CompanyActor) {
    return this.taxes.rates(a);
  }

  @Get('month')
  month(@CurrentActor() a: CompanyActor, @Query(new ZodPipe(z.object({ month }))) q: { month: string }) {
    return this.report.month(a, q.month);
  }

  @Post()
  set(@CurrentActor() a: CompanyActor, @Body(new ZodPipe(rateSchema)) b: z.infer<typeof rateSchema>) {
    return this.taxes.set(writer(a), b);
  }
}

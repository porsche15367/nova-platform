import { Body, Controller, Get, Param, ParseUUIDPipe, Put, Query } from '@nestjs/common';
import { z } from 'zod';
import { FINANCE_STATUSES } from '@nova/shared';
import { ZodPipe } from '../common/zod.pipe';
import { CurrentActor, type CompanyActor } from '../auth/decorators';
import { DealsService } from './deals.service';

@Controller('deals')
export class DealsController {
  constructor(private readonly deals: DealsService) {}

  @Get()
  list(@CurrentActor() a: CompanyActor, @Query('mine') mine?: string, @Query('status') status?: string) {
    const s = FINANCE_STATUSES.find((x) => x === status);
    return this.deals.list(a, { mine: mine === 'true', status: s });
  }

  @Put(':id/status')
  status(
    @CurrentActor() a: CompanyActor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(z.object({ status: z.enum(FINANCE_STATUSES) }))) b: { status: (typeof FINANCE_STATUSES)[number] },
  ) {
    return this.deals.setStatus(a, id, b.status);
  }
}

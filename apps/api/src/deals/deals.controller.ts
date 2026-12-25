import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { z } from 'zod';
import { FINANCE_STATUSES } from '@nova/shared';
import { ZodPipe } from '../common/zod.pipe';
import { pageQuery } from '../common/page';
import { CurrentActor, type CompanyActor } from '../auth/decorators';
import { DealsService } from './deals.service';
import { planDay } from './plan.schema';
import { ReservationsService } from './reservations.service';

const extendSchema = z.object({ until: planDay, reason: z.string().trim().min(3).max(500) });

const listSchema = z.object({
  mine: z.enum(['true', 'false']).optional(),
  status: z.enum(FINANCE_STATUSES).optional(),
  page: z.coerce.number().int().min(1).max(10_000).optional(),
  limit: pageQuery.limit,
  asOf: z.string().datetime({ offset: true }).optional(),
  total: z.enum(['true', 'false']).optional(),
});

@Controller('deals')
export class DealsController {
  constructor(
    private readonly deals: DealsService,
    private readonly reservations: ReservationsService,
  ) {}

  @Get()
  list(@CurrentActor() a: CompanyActor, @Query(new ZodPipe(listSchema)) q: z.infer<typeof listSchema>) {
    return this.deals.list(a, { mine: q.mine === 'true', status: q.status, page: q.page, limit: q.limit, asOf: q.asOf, withTotal: q.total === 'true' });
  }

  /** Gives a client more time on a reservation. Who may is decided per deal, by team and role. */
  @Post(':id/extend')
  extend(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(extendSchema)) b: z.infer<typeof extendSchema>) {
    return this.reservations.extend(a, id, b.until, b.reason);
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

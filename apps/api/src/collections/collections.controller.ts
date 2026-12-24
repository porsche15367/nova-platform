import { Body, Controller, ForbiddenException, Get, Param, ParseUUIDPipe, Post, Put, Query, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { COLLECT_VIEWS, MAX_PIASTERS, PLAN_TOTAL } from '@nova/shared';
import { hasRole } from '../auth/actor';
import { CurrentActor, Roles, type CompanyActor } from '../auth/decorators';
import { pageQuery } from '../common/page';
import { ZodPipe } from '../common/zod.pipe';
import { FinanceGuard } from '../finance/finance.guard';
import { CollectionsService } from './collections.service';

const day = z.iso.date().refine((d) => d >= '2000-01-01' && d <= '2099-12-31');
const reason = z.string().trim().min(3).max(300);
const listSchema = z.object({ view: z.enum(COLLECT_VIEWS), q: z.string().max(80).optional(), ...pageQuery });
const paymentSchema = z.object({ paidOn: day, amount: z.number().int().min(1).max(MAX_PIASTERS), proofId: z.uuid(), note: z.string().trim().max(300).nullish() });
const remindSchema = z.object({ at: z.iso.datetime({ offset: true }), reason });

/** The CEO and the GM read; only the accountant records, because a client's payment is what earns the commission. */
function writer(a: CompanyActor): CompanyActor {
  if (!hasRole(a, 'FINANCE')) throw new ForbiddenException('Only the accountant records collections');
  return a;
}

@Controller('collections')
@UseGuards(FinanceGuard)
@Roles('FINANCE', 'GM')
export class CollectionsController {
  constructor(private readonly collections: CollectionsService) {}

  @Get()
  list(@CurrentActor() a: CompanyActor, @Query(new ZodPipe(listSchema)) q: z.infer<typeof listSchema>) {
    return this.collections.list(a, q);
  }

  @Get('summary')
  summary(@CurrentActor() a: CompanyActor) {
    return this.collections.summary(a);
  }

  @Get(':dealId')
  get(@CurrentActor() a: CompanyActor, @Param('dealId', ParseUUIDPipe) id: string) {
    return this.collections.get(a, id);
  }

  @Post(':dealId/payments')
  add(@CurrentActor() a: CompanyActor, @Param('dealId', ParseUUIDPipe) id: string, @Body(new ZodPipe(paymentSchema)) b: z.infer<typeof paymentSchema>) {
    return this.collections.addPayment(writer(a), id, b);
  }

  @Post('payments/:id/remove')
  remove(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(z.object({ reason }))) b: { reason: string }) {
    return this.collections.removePayment(writer(a), id, b.reason);
  }

  @Post(':dealId/remind')
  remind(@CurrentActor() a: CompanyActor, @Param('dealId', ParseUUIDPipe) id: string, @Body(new ZodPipe(remindSchema)) b: z.infer<typeof remindSchema>) {
    return this.collections.remind(writer(a), id, b);
  }

  @Put(':dealId/follow')
  follow(@CurrentActor() a: CompanyActor, @Param('dealId', ParseUUIDPipe) id: string, @Body(new ZodPipe(z.object({ percent: z.number().int().min(1).max(PLAN_TOTAL) }))) b: { percent: number }) {
    return this.collections.follow(writer(a), id, b.percent);
  }
}

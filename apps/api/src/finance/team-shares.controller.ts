import { Body, Controller, Get, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { SHARE_ROLES } from '@nova/shared';
import { CurrentActor, Roles, type CompanyActor } from '../auth/decorators';
import { ZodPipe } from '../common/zod.pipe';
import { day } from './finance.controller';
import { FinanceGuard } from './finance.guard';
import { TeamPayoutsService } from './team-payouts.service';
import { TeamSharesService } from './team-shares.service';

const percent = z.number().int().min(0).max(10_000);
const reason = z.string().trim().min(3).max(300);
/** A role's default always has a number. A person's own can be taken off again with null. */
const rateSchema = z.union([
  z.strictObject({ role: z.enum(SHARE_ROLES), percent, startsOn: day, reason }),
  z.strictObject({ userId: z.uuid(), percent: percent.nullable(), startsOn: day, reason }),
  z.strictObject({ userId: z.uuid(), dealId: z.uuid(), percent: percent.nullable(), reason }),
]);
const decideSchema = z.object({ approve: z.boolean() });

/** The team's percentages, which the CEO sets, the GM proposes and the accountant reads, and what each person is owed. */
@Controller('finance/team')
@UseGuards(FinanceGuard)
@Roles('FINANCE', 'GM')
export class TeamSharesController {
  constructor(
    private readonly shares: TeamSharesService,
    private readonly payouts: TeamPayoutsService,
  ) {}

  @Get('owed')
  owed(@CurrentActor() a: CompanyActor) {
    return this.payouts.list(a);
  }

  @Get('owed/:userId')
  owedTo(@CurrentActor() a: CompanyActor, @Param('userId', ParseUUIDPipe) userId: string) {
    return this.payouts.person(a, userId);
  }

  @Get('rates')
  rates(@CurrentActor() a: CompanyActor) {
    return this.shares.rates(a);
  }

  @Post('rates')
  change(@CurrentActor() a: CompanyActor, @Body(new ZodPipe(rateSchema)) b: z.infer<typeof rateSchema>) {
    return this.shares.change(a, b);
  }

  @Post('rates/:id/decide')
  decide(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(decideSchema)) b: z.infer<typeof decideSchema>) {
    return this.shares.decide(a, id, b);
  }
}

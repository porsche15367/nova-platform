import { Body, Controller, Delete, Get, Param, Put } from '@nestjs/common';
import { z } from 'zod';
import { ROLES } from '@nova/shared';
import { ZodPipe } from '../common/zod.pipe';
import { CurrentActor, Roles, type CompanyActor } from '../auth/decorators';
import { SettingsService } from './settings.service';

const step = z.object({ enabled: z.boolean(), afterMinutes: z.number().int().min(0).max(24 * 60) });
const rulesSchema = z.object({
  clockMinutes: z.number().int().min(1).max(24 * 60),
  coldCallsUseClock: z.boolean(),
  alertRoles: z.array(z.enum([...ROLES, 'CEO'])),
  autoSwitch: z.object({ sameTeam: step, sameUnit: step, otherUnit: step }),
  targets: z.object({
    interestedPerDay: z.number().int().min(0).max(1000),
    meetingsPerWeek: z.number().int().min(0).max(1000),
  }),
  recycleRoles: z.array(z.enum(ROLES)),
  recycleSuggestAfterDays: z.number().int().min(1).max(365),
});
const targetSchema = z.object({
  userId: z.string().uuid(),
  interestedPerDay: z.number().int().min(0).max(1000),
  meetingsPerWeek: z.number().int().min(0).max(1000),
  reason: z.string().max(200).nullish(),
});

@Controller('settings')
export class SettingsController {
  constructor(private readonly settings: SettingsService) {}

  @Get('rules')
  rules(@CurrentActor() a: CompanyActor) {
    return this.settings.rules(a.companyId);
  }

  @Roles('GM')
  @Put('rules')
  update(@CurrentActor() a: CompanyActor, @Body(new ZodPipe(rulesSchema)) b: z.infer<typeof rulesSchema>) {
    return this.settings.updateRules(a.companyId, a.userId, b);
  }

  @Roles('GM', 'DIRECTOR', 'SALES_MANAGER', 'TEAM_LEADER')
  @Get('targets')
  targets(@CurrentActor() a: CompanyActor) {
    return this.settings.personalTargets(a.companyId);
  }

  @Roles('GM', 'SALES_MANAGER', 'TEAM_LEADER')
  @Put('targets')
  async setTarget(@CurrentActor() a: CompanyActor, @Body(new ZodPipe(targetSchema)) b: z.infer<typeof targetSchema>) {
    await this.settings.setPersonalTarget(a.companyId, b);
    return { ok: true };
  }

  @Roles('GM', 'SALES_MANAGER', 'TEAM_LEADER')
  @Delete('targets/:userId')
  async removeTarget(@CurrentActor() a: CompanyActor, @Param('userId') userId: string) {
    await this.settings.removePersonalTarget(a.companyId, userId);
    return { ok: true };
  }
}

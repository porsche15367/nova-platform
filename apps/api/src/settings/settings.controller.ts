import { Body, Controller, Delete, ForbiddenException, Get, Param, ParseUUIDPipe, Put } from '@nestjs/common';
import { z } from 'zod';
import { RESERVATION_MAX_DAYS, ROLES, resolveRules } from '@nova/shared';
import { ZodPipe } from '../common/zod.pipe';
import { CurrentActor, Roles, type CompanyActor } from '../auth/decorators';
import { hasRole, unitsWithRole } from '../auth/actor';
import { OrgService } from '../org/org.service';
import { SettingsService } from './settings.service';

const step = z.object({ enabled: z.boolean(), afterMinutes: z.number().int().min(0).max(24 * 60) });
const sameTeamStep = step.extend({ maxSalesmen: z.number().int().min(1).max(50).optional() });
const rulesSchema = z.object({
  clockMinutes: z.number().int().min(1).max(24 * 60),
  coldCallsUseClock: z.boolean(),
  alertRoles: z.array(z.enum([...ROLES, 'CEO'])),
  autoSwitch: z.object({ sameTeam: sameTeamStep, sameUnit: step, otherUnit: step }),
  targets: z.object({
    interestedPerDay: z.number().int().min(0).max(1000),
    meetingsPerWeek: z.number().int().min(0).max(1000),
  }),
  recycleRoles: z.array(z.enum(ROLES)),
  recycleSuggestAfterDays: z.number().int().min(1).max(365),
  /** Left out by an app from before it existed: the saved number stays. */
  reservationDays: z.number().int().min(1).max(RESERVATION_MAX_DAYS).optional(),
});
const targetSchema = z.object({
  userId: z.string().uuid(),
  interestedPerDay: z.number().int().min(0).max(1000),
  meetingsPerWeek: z.number().int().min(0).max(1000),
  reason: z.string().max(200).nullish(),
});

@Controller('settings')
export class SettingsController {
  constructor(
    private readonly settings: SettingsService,
    private readonly org: OrgService,
  ) {}

  /** GM and director set anyone's target; an SM only inside their unit; a TL only for their own salesmen. Nobody sets their own. */
  private async canManage(a: CompanyActor, userId: string) {
    if (userId === a.userId && !hasRole(a, 'CEO')) return false;
    if (hasRole(a, 'CEO', 'GM', 'DIRECTOR')) return true;
    const pos = await this.org.position(a.companyId, userId);
    if (!pos || pos.role !== 'SALESMAN') return false;
    if (pos.salesUnitId && unitsWithRole(a, 'SALES_MANAGER').includes(pos.salesUnitId)) return true;
    return !!pos.teamId && unitsWithRole(a, 'TEAM_LEADER').includes(pos.teamId);
  }

  private async assertCanManage(a: CompanyActor, userId: string) {
    if (!(await this.canManage(a, userId))) throw new ForbiddenException('You can only set targets for your own salesmen');
  }

  @Get('rules')
  rules(@CurrentActor() a: CompanyActor) {
    return this.settings.rules(a.companyId);
  }

  @Roles('GM')
  @Put('rules')
  async update(@CurrentActor() a: CompanyActor, @Body(new ZodPipe(rulesSchema)) b: z.infer<typeof rulesSchema>) {
    return this.settings.updateRules(a.companyId, a.userId, resolveRules({ ...(await this.settings.rules(a.companyId)), ...b }));
  }

  @Roles('GM', 'DIRECTOR', 'SALES_MANAGER', 'TEAM_LEADER')
  @Get('targets')
  async targets(@CurrentActor() a: CompanyActor) {
    const all = await this.settings.personalTargets(a.companyId);
    if (hasRole(a, 'CEO', 'GM', 'DIRECTOR')) return all;
    const mine = [];
    for (const t of all) if (await this.canManage(a, t.userId)) mine.push(t);
    return mine;
  }

  @Roles('GM', 'DIRECTOR', 'SALES_MANAGER', 'TEAM_LEADER')
  @Put('targets')
  async setTarget(@CurrentActor() a: CompanyActor, @Body(new ZodPipe(targetSchema)) b: z.infer<typeof targetSchema>) {
    await this.assertCanManage(a, b.userId);
    await this.settings.setPersonalTarget(a.companyId, a.userId, b);
    return { ok: true };
  }

  @Roles('GM', 'DIRECTOR', 'SALES_MANAGER', 'TEAM_LEADER')
  @Delete('targets/:userId')
  async removeTarget(@CurrentActor() a: CompanyActor, @Param('userId', ParseUUIDPipe) userId: string) {
    await this.assertCanManage(a, userId);
    await this.settings.removePersonalTarget(a.companyId, a.userId, userId);
    return { ok: true };
  }
}

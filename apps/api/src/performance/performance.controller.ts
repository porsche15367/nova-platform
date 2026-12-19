import { BadRequestException, Controller, Get, Query } from '@nestjs/common';
import { CurrentActor, NoCompanyNeeded, Roles, type CompanyActor } from '../auth/decorators';
import type { Actor } from '../auth/actor';
import { PerformanceService } from './performance.service';

@Controller('performance')
export class PerformanceController {
  constructor(private readonly perf: PerformanceService) {}

  @Get('me')
  mine(@CurrentActor() a: CompanyActor) {
    return this.perf.mine(a);
  }

  /** scope = TEAM | SALES_UNIT | COMPANY. Without id, the caller's own team or unit. */
  @Roles('GM', 'DIRECTOR', 'SALES_MANAGER', 'TEAM_LEADER')
  @Get('dashboard')
  dashboard(@CurrentActor() a: CompanyActor, @Query('scope') scope: string, @Query('id') id?: string) {
    if (scope !== 'TEAM' && scope !== 'SALES_UNIT' && scope !== 'COMPANY') throw new BadRequestException('Bad scope');
    return this.perf.dashboard(a, scope, id);
  }

  @NoCompanyNeeded()
  @Roles('CEO')
  @Get('group')
  group(@CurrentActor() a: Actor) {
    return this.perf.group(a);
  }
}

import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { z } from 'zod';
import { ZodPipe } from '../common/zod.pipe';
import { pageQuery } from '../common/page';
import { CurrentActor, type CompanyActor } from '../auth/decorators';
import { planDay, planName, planSteps } from './plan.schema';
import { PlansService } from './plans.service';

const projectPlan = z.object({ name: planName, active: z.boolean().optional(), steps: planSteps });
const dealPlan = z.object({
  name: planName,
  contractDate: planDay,
  steps: planSteps,
  reason: z.string().trim().max(500).nullish(),
  version: z.number().int().min(0),
});
const check = z.object({ version: z.number().int().min(1), ok: z.boolean(), note: z.string().trim().max(500).nullish() });
const list = z.object({ todo: z.enum(['true', 'false']).optional(), ...pageQuery });

@Controller('inventory')
export class ProjectPlansController {
  constructor(private readonly plans: PlansService) {}

  @Get('projects/:id/plans')
  forProject(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string) {
    return this.plans.forProject(a, id);
  }

  @Post('projects/:id/plans')
  create(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(projectPlan)) b: z.infer<typeof projectPlan>) {
    return this.plans.createProjectPlan(a, id, b);
  }

  @Put('plans/:id')
  update(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(projectPlan)) b: z.infer<typeof projectPlan>) {
    return this.plans.updateProjectPlan(a, id, b);
  }

  /** The plans a salesman can pick for this unit, and the one this lead's reservation already has. */
  @Get('properties/:id/plans')
  choices(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string, @Query(new ZodPipe(z.object({ forLead: z.string().uuid() }))) q: { forLead: string }) {
    return this.plans.choices(a, id, q.forLead);
  }
}

@Controller('deals')
export class DealPlansController {
  constructor(private readonly plans: PlansService) {}

  @Get('plans')
  list(@CurrentActor() a: CompanyActor, @Query(new ZodPipe(list)) q: z.infer<typeof list>) {
    return this.plans.list(a, { todo: q.todo === 'true', limit: q.limit, cursor: q.cursor });
  }

  @Get(':id/plan')
  get(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string) {
    return this.plans.get(a, id);
  }

  @Put(':id/plan')
  set(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(dealPlan)) b: z.infer<typeof dealPlan>) {
    return this.plans.set(a, id, b);
  }

  @Post(':id/plan/check')
  check(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(check)) b: z.infer<typeof check>) {
    return this.plans.check(a, id, b);
  }
}

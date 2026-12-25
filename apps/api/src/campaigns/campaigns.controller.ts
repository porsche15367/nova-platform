import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { CAMPAIGN_STATUSES, LEAD_SOURCES } from '@nova/shared';
import { ZodPipe } from '../common/zod.pipe';
import { pageQuery } from '../common/page';
import { CurrentActor, Roles, type CompanyActor } from '../auth/decorators';
import { CampaignsService } from './campaigns.service';

const day = z.string().date();
const campaignSchema = z.object({
  /** Inner runs of spaces collapse, so an import can't miss a campaign over a double space. */
  name: z
    .string()
    .trim()
    .min(2)
    .max(120)
    .transform((v) => v.replace(/\s+/g, ' ')),
  channel: z.enum(LEAD_SOURCES),
  projectId: z.string().uuid().nullish(),
  startsOn: day,
  endsOn: day.nullish(),
  budget: z.number().int().min(1).max(100_000_000_000).nullish(),
  notes: z.string().trim().max(1000).nullish(),
  status: z.enum(CAMPAIGN_STATUSES).optional(),
});
const listSchema = z.object({ q: z.string().max(80).optional(), status: z.enum(CAMPAIGN_STATUSES).optional(), ...pageQuery });
const optionsSchema = z.object({ q: z.string().max(80).optional(), status: z.enum(CAMPAIGN_STATUSES).optional(), id: z.string().uuid().optional() });
const insightsSchema = z.object({
  from: day.optional(),
  to: day.optional(),
  channel: z.enum(LEAD_SOURCES).optional(),
  projectId: z.string().uuid().optional(),
});

/** Marketing campaigns. Salesmen are refused everywhere here; they never see where a lead came from beyond its source. */
@Controller('campaigns')
export class CampaignsController {
  constructor(private readonly campaigns: CampaignsService) {}

  @Roles('CEO', 'GM', 'OPERATIONS', 'ADMIN')
  @Get()
  list(@CurrentActor() a: CompanyActor, @Query(new ZodPipe(listSchema)) q: z.infer<typeof listSchema>) {
    return this.campaigns.list(a, q);
  }

  /** Names to pick from, newest first: the Add lead form, and the filter in All leads. */
  @Roles('CEO', 'GM', 'DIRECTOR', 'OPERATIONS', 'ADMIN', 'SALES_MANAGER', 'TEAM_LEADER')
  @Get('options')
  options(@CurrentActor() a: CompanyActor, @Query(new ZodPipe(optionsSchema)) q: z.infer<typeof optionsSchema>) {
    return this.campaigns.options(a, q);
  }

  @Roles('CEO', 'GM', 'DIRECTOR')
  @Get('insights')
  insights(@CurrentActor() a: CompanyActor, @Query(new ZodPipe(insightsSchema)) q: z.infer<typeof insightsSchema>) {
    return this.campaigns.insights(a, q);
  }

  @Roles('CEO', 'GM', 'OPERATIONS', 'ADMIN')
  @Post()
  create(@CurrentActor() a: CompanyActor, @Body(new ZodPipe(campaignSchema)) b: z.infer<typeof campaignSchema>) {
    return this.campaigns.create(a, b);
  }

  @Roles('CEO', 'GM', 'OPERATIONS', 'ADMIN')
  @Patch(':id')
  update(
    @CurrentActor() a: CompanyActor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(campaignSchema.partial())) b: Partial<z.infer<typeof campaignSchema>>,
  ) {
    return this.campaigns.update(a, id, b);
  }

  @Roles('CEO', 'GM', 'OPERATIONS', 'ADMIN')
  @Delete(':id')
  remove(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string) {
    return this.campaigns.remove(a, id);
  }
}

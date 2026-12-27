import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { ASSIGNED_WINDOWS, LEAD_ACTIONS, LEAD_KINDS, LEAD_SOURCES, LEAD_STAGES, LEAD_STATUSES, LOST_REASONS, MEETING_PLACES, MEETING_RESULTS, MEETING_WINDOWS, PROPERTY_TYPES, REFERRAL_EDITORS, type ReferrerInput } from '@nova/shared';
import { ZodPipe } from '../common/zod.pipe';
import { pageQuery } from '../common/page';
import { planDay } from '../deals/plan.schema';
import { CurrentActor, Roles, type CompanyActor } from '../auth/decorators';
import { LeadsService } from './leads.service';
import { LeadActionsService } from './lead-actions.service';
import { LeadQueriesService } from './lead-queries.service';

/** Who referred a client: one of the company's clients by phone, an employee, or somebody else by name. */
const referrerSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('CLIENT'), phone: z.string().min(6).max(30) }),
  z.object({ kind: z.literal('EMPLOYEE'), userId: z.string().uuid() }),
  z.object({ kind: z.literal('OTHER'), name: z.string().trim().min(2).max(120) }),
]);

const createSchema = z.object({
  phone: z.string().min(6).max(30),
  clientName: z.string().min(2).max(120),
  kind: z.enum(LEAD_KINDS).optional(),
  campaignId: z.string().uuid().nullish(),
  campaign: z.string().max(200).nullish(),
  source: z.enum(LEAD_SOURCES).optional(),
  propertyType: z.enum(PROPERTY_TYPES).nullish(),
  rooms: z.number().int().min(0).max(50).nullish(),
  bathrooms: z.number().int().min(0).max(50).nullish(),
  project: z.string().max(120).nullish(),
  developer: z.string().max(120).nullish(),
  budgetMin: z.number().int().min(0).nullish(),
  budgetMax: z.number().int().min(0).nullish(),
  note: z.string().max(2000).nullish(),
  referrer: referrerSchema.nullish(),
  referredBy: z.string().max(120).nullish(),
  sendToSalesmanId: z.string().uuid().nullish(),
});
/** Query flags: only "true" turns one on. */
const flag = z
  .enum(['true', 'false'])
  .optional()
  .transform((v) => v === 'true');
const listSchema = z.object({
  view: z.enum(['mine', 'myLeads', 'waiting', 'all', 'callbacks', 'meetings', 'overdue']).optional(),
  kind: z.enum(LEAD_KINDS).optional(),
  status: z.enum(LEAD_STATUSES).optional(),
  stage: z.enum(LEAD_STAGES).optional(),
  q: z.string().max(60).optional(),
  teamId: z.string().uuid().optional(),
  salesUnitId: z.string().uuid().optional(),
  ...pageQuery,
  needsAction: flag,
  closed: flag,
  open: flag,
  propertyType: z.enum(PROPERTY_TYPES).optional(),
  source: z.enum(LEAD_SOURCES).optional(),
  assigned: z.enum(ASSIGNED_WINDOWS).optional(),
  /** A campaign, or NONE for the leads that came from no campaign. */
  campaignId: z.union([z.string().uuid(), z.literal('NONE')]).optional(),
  /** view=meetings only: today's, the ones after today, or those past their time with nothing recorded. */
  when: z.enum(MEETING_WINDOWS).optional(),
});
const myFiltersSchema = listSchema.pick({ q: true, propertyType: true, source: true, assigned: true });
const assignSchema = z.object({
  toUserId: z.string().uuid(),
  reason: z.string().max(500).nullish(),
  /** Who held the lead when the caller looked; a different holder now means 409 (someone moved it first). */
  expectHolderId: z.string().uuid().nullable().optional(),
});
const actionSchema = z.object({
  action: z.enum(LEAD_ACTIONS),
  note: z.string().max(2000).nullish(),
  callbackAt: z.string().datetime({ offset: true }).nullish(),
  meetingAt: z.string().datetime({ offset: true }).nullish(),
  meetingPlace: z.enum(MEETING_PLACES).nullish(),
  meetingResult: z.enum(MEETING_RESULTS).nullish(),
  lostReason: z.enum(LOST_REASONS).nullish(),
  deal: z
    .object({
      propertyId: z.string().uuid().nullish(),
      unit: z.string().trim().max(120).nullish(),
      value: z.number().positive(),
      confirmValue: z.boolean().optional(),
      project: z.string().max(120).nullish(),
      developer: z.string().max(120).nullish(),
      plan: z.object({ planId: z.string().uuid().nullish(), contractDate: planDay.nullish(), note: z.string().trim().max(500).nullish() }).nullish(),
    })
    .nullish(),
  contractAttachmentIds: z.array(z.string().uuid()).max(5).optional(),
});

const FIELD_NAMES: Record<string, string> = { phone: 'Phone', clientName: 'Name', source: 'Source', budgetMin: 'Budget from', budgetMax: 'Budget to' };

function rowError(e: z.ZodError) {
  const i = e.issues[0];
  const field = String(i?.path[0] ?? '');
  if (field === 'phone') return 'Phone number looks too short or too long';
  return `${FIELD_NAMES[field] ?? field ?? 'Row'}: ${i?.message ?? 'invalid'}`;
}

@Controller('leads')
export class LeadsController {
  constructor(
    private readonly leads: LeadsService,
    private readonly actions: LeadActionsService,
    private readonly queries: LeadQueriesService,
  ) {}

  @Get()
  list(@CurrentActor() a: CompanyActor, @Query(new ZodPipe(listSchema)) q: z.infer<typeof listSchema>) {
    return this.queries.list(a, q);
  }

  /** Older history for a lead, newest pages first (the lead itself carries the newest page). */
  @Get(':id/history')
  history(
    @CurrentActor() a: CompanyActor,
    @Param('id', ParseUUIDPipe) id: string,
    @Query(new ZodPipe(z.object(pageQuery))) q: { limit?: number; cursor?: string },
  ) {
    return this.queries.historyPage(a, id, q);
  }

  @Get('waiting-count')
  waitingCount(@CurrentActor() a: CompanyActor) {
    return this.queries.waitingCount(a);
  }

  /** Booked meetings in the caller's reach: today's, coming up, and still waiting for a result. */
  @Get('meeting-counts')
  meetingCounts(@CurrentActor() a: CompanyActor) {
    return this.queries.meetingCounts(a);
  }

  /** Callbacks and meetings of one day, today when no day is given. */
  @Get('agenda')
  agenda(@CurrentActor() a: CompanyActor, @Query(new ZodPipe(z.object({ day: planDay.optional() }))) q: { day?: string }) {
    return this.queries.agenda(a, q.day);
  }

  /** Employees who may have referred a client, by name. */
  @Roles(...REFERRAL_EDITORS)
  @Get('referrers')
  referrers(@CurrentActor() a: CompanyActor, @Query(new ZodPipe(z.object({ q: z.string().max(60).optional() }))) q: { q?: string }) {
    return this.queries.referrers(a, q.q ?? '');
  }

  @Get('counts')
  counts(@CurrentActor() a: CompanyActor, @Query(new ZodPipe(myFiltersSchema)) f: z.infer<typeof myFiltersSchema>) {
    return this.queries.myCounts(a, f);
  }

  @Get('check-phone')
  check(@CurrentActor() a: CompanyActor, @Query('phone') phone: string) {
    return this.leads.checkPhone(a, phone ?? '');
  }

  @Post()
  create(@CurrentActor() a: CompanyActor, @Body(new ZodPipe(createSchema)) b: z.infer<typeof createSchema>) {
    return this.leads.create(a, b);
  }

  /** Bulk add, e.g. from an Excel sheet parsed in the browser. */
  @Post('bulk')
  bulk(
    @CurrentActor() a: CompanyActor,
    @Body(new ZodPipe(z.object({ rows: z.array(z.unknown()).min(1).max(500) }))) b: { rows: unknown[] },
  ) {
    // Check each row on its own so one typo is reported for its row and the good rows still go in.
    const rows = b.rows.map((r) => {
      const p = createSchema.safeParse(r);
      return p.success ? p.data : { error: rowError(p.error) };
    });
    return this.leads.createMany(a, rows);
  }

  @Get(':id')
  detail(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string) {
    return this.queries.detail(a, id);
  }

  @Get(':id/targets')
  targets(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string) {
    return this.leads.targets(a, id);
  }

  @Post(':id/assign')
  assign(
    @CurrentActor() a: CompanyActor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(assignSchema)) b: z.infer<typeof assignSchema>,
  ) {
    return this.leads.assign(a, id, b.toUserId, b.reason, b.expectHolderId);
  }

  /** Correct which campaign brought a lead in. The change goes into the lead's history. */
  @Roles('CEO', 'GM', 'OPERATIONS', 'ADMIN')
  @Post(':id/campaign')
  campaign(
    @CurrentActor() a: CompanyActor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(z.object({ campaignId: z.string().uuid().nullable() }))) b: { campaignId: string | null },
  ) {
    return this.leads.setCampaign(a, id, b.campaignId);
  }

  /** Set or correct who referred the client; null clears it. The change goes into the lead's history. */
  @Roles(...REFERRAL_EDITORS)
  @Post(':id/referrer')
  referrer(
    @CurrentActor() a: CompanyActor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(z.object({ referrer: referrerSchema.nullable() }))) b: { referrer: ReferrerInput | null },
  ) {
    return this.leads.setReferrer(a, id, b.referrer);
  }

  @Post(':id/recycle')
  recycle(
    @CurrentActor() a: CompanyActor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(assignSchema)) b: z.infer<typeof assignSchema>,
  ) {
    return this.leads.recycle(a, id, b.toUserId, b.reason, b.expectHolderId);
  }

  @Post(':id/actions')
  action(
    @CurrentActor() a: CompanyActor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(actionSchema)) b: z.infer<typeof actionSchema>,
  ) {
    return this.actions.recordAction(a, id, b);
  }
}

import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { FINISHINGS, PROPERTY_STATUSES, PROPERTY_TYPES } from '@nova/shared';
import { ZodPipe } from '../common/zod.pipe';
import { pageQuery } from '../common/page';
import { CurrentActor, type CompanyActor } from '../auth/decorators';
import { InventoryService } from './inventory.service';
import { UnitImportService, unitImportSchema } from './unit-import.service';

const text = (max: number) => z.string().trim().max(max).nullish();
/** A name or code: trimmed, inner runs of spaces collapsed, so "QA  Developer" and "QA Developer" are the same. */
const label = (min: number, max: number) => z.string().trim().min(min).max(max).transform((v) => v.replace(/\s+/g, ' '));
const count = z.number().int().min(0).max(1000).nullish();

const developerSchema = z.object({ name: label(2, 120), notes: text(1000) });
const projectSchema = z.object({
  developerId: z.string().uuid(),
  name: label(2, 120),
  location: text(200),
  deliveryYear: z.number().int().min(1990).max(2100).nullish(),
  notes: text(1000),
});
const propertySchema = z.object({
  projectId: z.string().uuid(),
  code: label(1, 40),
  propertyType: z.enum(PROPERTY_TYPES),
  building: text(40),
  floor: z.number().int().min(-5).max(200).nullish(),
  areaSqm: z.number().int().min(1).max(100_000).nullish(),
  rooms: count,
  bathrooms: count,
  finishing: z.enum(FINISHINGS).nullish(),
  price: z.number().positive().max(100_000_000_000),
  status: z.enum(PROPERTY_STATUSES).optional(),
  notes: text(1000),
});

type DeveloperBody = z.infer<typeof developerSchema>;
type ProjectBody = z.infer<typeof projectSchema>;
type PropertyBody = z.infer<typeof propertySchema>;

const propertyFilterSchema = z.object({
  developerId: z.string().uuid().optional(),
  projectId: z.string().uuid().optional(),
  status: z.enum(PROPERTY_STATUSES).optional(),
  propertyType: z.enum(PROPERTY_TYPES).optional(),
  q: z.string().max(80).optional(),
  forLead: z.string().uuid().optional(),
});
type PropertyQuery = z.infer<typeof propertyFilterSchema>;

const matchSchema = z.object({ lead: z.string().uuid(), limit: z.coerce.number().int().min(1).max(50).optional() });

@Controller('inventory')
export class InventoryController {
  constructor(
    private readonly inv: InventoryService,
    private readonly units: UnitImportService,
  ) {}

  @Get('summary')
  summary(@CurrentActor() a: CompanyActor) {
    return this.inv.summary(a);
  }

  /** A price list from Excel. apply: false only says what it would do. */
  @Post('import')
  @HttpCode(200)
  import(@CurrentActor() a: CompanyActor, @Body(new ZodPipe(unitImportSchema)) b: z.infer<typeof unitImportSchema>) {
    return this.units.run(a, b.rows, b.apply);
  }

  @Get('developers')
  developers(@CurrentActor() a: CompanyActor, @Query(new ZodPipe(z.object({ q: z.string().max(80).optional(), ...pageQuery }))) q: { q?: string; limit?: number; cursor?: string }) {
    return this.inv.developers(a, q);
  }

  @Post('developers')
  createDeveloper(@CurrentActor() a: CompanyActor, @Body(new ZodPipe(developerSchema)) b: DeveloperBody) {
    return this.inv.createDeveloper(a, b);
  }

  @Patch('developers/:id')
  updateDeveloper(
    @CurrentActor() a: CompanyActor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(developerSchema.partial())) b: Partial<DeveloperBody>,
  ) {
    return this.inv.updateDeveloper(a, id, b);
  }

  @Delete('developers/:id')
  deleteDeveloper(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string) {
    return this.inv.deleteDeveloper(a, id);
  }

  @Get('projects')
  projects(
    @CurrentActor() a: CompanyActor,
    @Query(new ZodPipe(z.object({ developerId: z.string().uuid().optional(), id: z.string().uuid().optional(), q: z.string().max(80).optional(), ...pageQuery })))
    q: { developerId?: string; id?: string; q?: string; limit?: number; cursor?: string },
  ) {
    return this.inv.projects(a, q);
  }

  @Post('projects')
  createProject(@CurrentActor() a: CompanyActor, @Body(new ZodPipe(projectSchema)) b: ProjectBody) {
    return this.inv.createProject(a, b);
  }

  @Patch('projects/:id')
  updateProject(
    @CurrentActor() a: CompanyActor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(projectSchema.partial())) b: Partial<ProjectBody>,
  ) {
    return this.inv.updateProject(a, id, b);
  }

  @Delete('projects/:id')
  deleteProject(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string) {
    return this.inv.deleteProject(a, id);
  }

  @Get('properties')
  properties(@CurrentActor() a: CompanyActor, @Query(new ZodPipe(propertyFilterSchema.extend(pageQuery))) f: PropertyQuery & { limit?: number; cursor?: string }) {
    return this.inv.properties(a, f);
  }

  /** How many units match, so a capped picker can say "Showing 100 of 840". */
  @Get('properties/count')
  propertiesCount(@CurrentActor() a: CompanyActor, @Query(new ZodPipe(propertyFilterSchema)) f: PropertyQuery) {
    return this.inv.propertiesCount(a, f);
  }

  /** Available units that suit what a lead's client asked for, the closest first. */
  @Get('matches')
  matches(@CurrentActor() a: CompanyActor, @Query(new ZodPipe(matchSchema)) q: z.infer<typeof matchSchema>) {
    return this.inv.matches(a, q.lead, q.limit);
  }

  @Get('properties/:id/holder')
  holder(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string) {
    return this.inv.holder(a, id);
  }

  @Post('properties')
  createProperty(@CurrentActor() a: CompanyActor, @Body(new ZodPipe(propertySchema)) b: PropertyBody) {
    return this.inv.createProperty(a, b);
  }

  @Patch('properties/:id')
  updateProperty(
    @CurrentActor() a: CompanyActor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(propertySchema.partial().extend({ releaseLiveDeal: z.boolean().optional(), releaseReason: z.string().trim().min(3).max(300).optional() })))
    b: Partial<PropertyBody> & { releaseLiveDeal?: boolean; releaseReason?: string },
  ) {
    const { releaseLiveDeal, releaseReason, ...input } = b;
    return this.inv.updateProperty(a, id, input, { releaseLiveDeal, releaseReason });
  }

  @Delete('properties/:id')
  deleteProperty(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string) {
    return this.inv.deleteProperty(a, id);
  }
}

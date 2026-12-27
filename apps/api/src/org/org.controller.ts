import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { HANDOVER_CHOICES, ORG_UNIT_KINDS, ROLES, type HandoverChoice } from '@nova/shared';
import { ZodPipe } from '../common/zod.pipe';
import { pageQuery } from '../common/page';
import { CurrentActor, NoCompanyNeeded, Roles, type CompanyActor } from '../auth/decorators';
import type { Actor } from '../auth/actor';
import { OrgAdminService } from './org-admin.service';

const companySchema = z.object({
  name: z.string().min(2).max(120),
  slug: z.string().regex(/^[a-z0-9-]{2,40}$/),
  sectorId: z.string().uuid().nullish(),
  modules: z.array(z.string()).optional(),
});
const unitSchema = z.object({ parentId: z.string().uuid(), kind: z.enum(ORG_UNIT_KINDS), name: z.string().min(1) });
const userSchema = z.object({
  /** Whose login it is. Required where the company keeps employee files. */
  employeeId: z.uuid().optional(),
  name: z.string().min(2).max(120).optional(),
  email: z.string().email(),
  phone: z.string().nullish(),
  password: z.string().min(10, 'At least 10 characters'),
  orgUnitId: z.string().uuid(),
  role: z.enum(ROLES),
  /** Only the CEO can create someone straight into a company other than the active one. */
  companyId: z.string().uuid().optional(),
});
const updateUserSchema = z.object({
  name: z.string().min(2).max(120).optional(),
  email: z.string().email().optional(),
  phone: z.string().nullish(),
});
const passwordSchema = z.object({ password: z.string().min(10, 'At least 10 characters') });
/** Who takes the open leads of someone who leaves. Needed only when there are some and someone can take them. */
const handover = z.enum(HANDOVER_CHOICES).optional();
const activeSchema = z.object({ active: z.boolean(), handover });
const moveSchema = z.object({ orgUnitId: z.string().uuid(), role: z.enum(ROLES), handover });
const renameSchema = z.object({ name: z.string().min(1).max(80) });
const membershipSchema = z.object({
  userId: z.string().uuid(),
  companyId: z.string().uuid(),
  orgUnitId: z.string().uuid(),
  role: z.enum(ROLES),
});

@Controller('org')
export class OrgController {
  constructor(private readonly org: OrgAdminService) {}

  @NoCompanyNeeded()
  @Get('companies')
  companies(@CurrentActor() actor: Actor) {
    return this.org.listCompanies(actor);
  }

  @NoCompanyNeeded()
  @Roles('CEO')
  @Post('sectors')
  sector(@CurrentActor() actor: Actor, @Body(new ZodPipe(z.object({ name: z.string().min(2) }))) b: { name: string }) {
    return this.org.createSector(actor, b.name);
  }

  @NoCompanyNeeded()
  @Roles('CEO')
  @Post('companies')
  createCompany(@CurrentActor() actor: Actor, @Body(new ZodPipe(companySchema)) b: z.infer<typeof companySchema>) {
    return this.org.createCompany(actor, b);
  }

  /** The CEO can read another company's tree, e.g. to place someone there. */
  @Get('tree')
  tree(@CurrentActor() actor: CompanyActor, @Query('companyId') companyId?: string) {
    if (companyId && companyId !== actor.companyId) {
      if (actor.groupRole !== 'CEO') throw new ForbiddenException('You can only see your own company');
      if (!z.string().uuid().safeParse(companyId).success) throw new BadRequestException('Bad company id');
      return this.org.tree(companyId);
    }
    return this.org.tree(actor.companyId);
  }

  @Roles('CEO', 'GM', 'ADMIN')
  @Get('people')
  people(
    @CurrentActor() actor: CompanyActor,
    @Query(
      new ZodPipe(
        z.object({
          q: z.string().max(80).optional(),
          userId: z.string().uuid().optional(),
          active: z.enum(['true', 'false']).transform((v) => v === 'true').optional(),
          ...pageQuery,
        }),
      ),
    )
    q: { q?: string; userId?: string; active?: boolean; limit?: number; cursor?: string },
  ) {
    return this.org.people(actor.companyId, q);
  }

  @Roles('CEO', 'GM', 'ADMIN')
  @Patch('units/:id')
  renameUnit(
    @CurrentActor() actor: CompanyActor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(renameSchema)) b: z.infer<typeof renameSchema>,
  ) {
    return this.org.renameUnit(actor, id, b.name);
  }

  @Roles('CEO', 'GM', 'ADMIN')
  @Delete('units/:id')
  deleteUnit(@CurrentActor() actor: CompanyActor, @Param('id', ParseUUIDPipe) id: string) {
    return this.org.deleteUnit(actor, id);
  }

  @Roles('CEO', 'GM', 'ADMIN')
  @Patch('users/:id')
  updateUser(
    @CurrentActor() actor: CompanyActor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(updateUserSchema)) b: z.infer<typeof updateUserSchema>,
  ) {
    return this.org.updateUser(actor, id, b);
  }

  @Roles('CEO', 'GM', 'ADMIN')
  @Post('users/:id/password')
  password(
    @CurrentActor() actor: CompanyActor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(passwordSchema)) b: z.infer<typeof passwordSchema>,
  ) {
    return this.org.setPassword(actor, id, b.password);
  }

  @Roles('CEO', 'GM', 'ADMIN')
  @Post('users/:id/active')
  active(
    @CurrentActor() actor: CompanyActor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(activeSchema)) b: z.infer<typeof activeSchema>,
  ) {
    return this.org.setActive(actor, id, b.active, b.handover);
  }

  /** How many open leads this person would leave behind, and who could take them. */
  @Roles('CEO', 'GM', 'ADMIN')
  @Get('users/:id/handover')
  handoverPlan(
    @CurrentActor() actor: CompanyActor,
    @Param('id', ParseUUIDPipe) id: string,
    @Query(new ZodPipe(z.object({ membershipId: z.string().uuid().optional() }))) q: { membershipId?: string },
  ) {
    return this.org.handoverPlan(actor, id, q.membershipId);
  }

  @Roles('CEO', 'GM', 'ADMIN')
  @Patch('memberships/:id')
  move(
    @CurrentActor() actor: CompanyActor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(moveSchema)) b: z.infer<typeof moveSchema>,
  ) {
    return this.org.moveMembership(actor, actor.companyId, id, b);
  }

  @Roles('CEO', 'GM', 'ADMIN')
  @Post('units')
  unit(@CurrentActor() actor: CompanyActor, @Body(new ZodPipe(unitSchema)) b: z.infer<typeof unitSchema>) {
    return this.org.createUnit(actor, b);
  }

  /** Creates a login and places it in the active company in one step. */
  @Roles('CEO', 'GM', 'ADMIN')
  @Post('users')
  async user(@CurrentActor() actor: CompanyActor, @Body(new ZodPipe(userSchema)) b: z.infer<typeof userSchema>) {
    const companyId = b.companyId ?? actor.companyId;
    if (companyId !== actor.companyId && actor.groupRole !== 'CEO') throw new ForbiddenException('You can only add people to your own company');
    return this.org.createPlacedUser(actor, { ...b, companyId });
  }

  @NoCompanyNeeded()
  @Roles('CEO', 'GM', 'ADMIN')
  @Post('memberships')
  membership(@CurrentActor() actor: Actor, @Body(new ZodPipe(membershipSchema)) b: z.infer<typeof membershipSchema>) {
    return this.org.addMembership(actor, b);
  }

  @Roles('CEO', 'GM', 'ADMIN')
  @Delete('memberships/:id')
  async removeMembership(
    @CurrentActor() actor: CompanyActor,
    @Param('id', ParseUUIDPipe) id: string,
    @Query(new ZodPipe(z.object({ handover }))) q: { handover?: HandoverChoice },
  ) {
    await this.org.deactivateMembership(actor, actor.companyId, id, q.handover);
    return { ok: true };
  }
}

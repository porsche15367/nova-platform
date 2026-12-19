import { Body, Controller, Delete, Get, Param, Post } from '@nestjs/common';
import { z } from 'zod';
import { ORG_UNIT_KINDS, ROLES } from '@nova/shared';
import { ZodPipe } from '../common/zod.pipe';
import { CurrentActor, NoCompanyNeeded, Roles, type CompanyActor } from '../auth/decorators';
import type { Actor } from '../auth/actor';
import { OrgService } from './org.service';

const companySchema = z.object({
  name: z.string().min(2),
  slug: z.string().regex(/^[a-z0-9-]{2,40}$/),
  sectorId: z.string().uuid().nullish(),
  modules: z.array(z.string()).optional(),
});
const unitSchema = z.object({ parentId: z.string().uuid(), kind: z.enum(ORG_UNIT_KINDS), name: z.string().min(1) });
const userSchema = z.object({
  name: z.string().min(2),
  email: z.string().email(),
  phone: z.string().nullish(),
  password: z.string().min(10, 'At least 10 characters'),
  orgUnitId: z.string().uuid(),
  role: z.enum(ROLES),
});
const membershipSchema = z.object({
  userId: z.string().uuid(),
  companyId: z.string().uuid(),
  orgUnitId: z.string().uuid(),
  role: z.enum(ROLES),
});

@Controller('org')
export class OrgController {
  constructor(private readonly org: OrgService) {}

  @NoCompanyNeeded()
  @Get('companies')
  companies(@CurrentActor() actor: Actor) {
    return this.org.listCompanies(actor);
  }

  @NoCompanyNeeded()
  @Roles('CEO')
  @Post('sectors')
  sector(@Body(new ZodPipe(z.object({ name: z.string().min(2) }))) b: { name: string }) {
    return this.org.createSector(b.name);
  }

  @NoCompanyNeeded()
  @Roles('CEO')
  @Post('companies')
  createCompany(@Body(new ZodPipe(companySchema)) b: z.infer<typeof companySchema>) {
    return this.org.createCompany(b);
  }

  @Get('tree')
  tree(@CurrentActor() actor: CompanyActor) {
    return this.org.tree(actor.companyId);
  }

  @Roles('GM', 'ADMIN')
  @Post('units')
  unit(@CurrentActor() actor: CompanyActor, @Body(new ZodPipe(unitSchema)) b: z.infer<typeof unitSchema>) {
    return this.org.createUnit(actor.companyId, b);
  }

  /** Creates a login and places it in the active company in one step. */
  @Roles('GM', 'ADMIN')
  @Post('users')
  async user(@CurrentActor() actor: CompanyActor, @Body(new ZodPipe(userSchema)) b: z.infer<typeof userSchema>) {
    const u = await this.org.createUser(b);
    await this.org.addMembership(actor, { userId: u.id, companyId: actor.companyId, orgUnitId: b.orgUnitId, role: b.role });
    return u;
  }

  @NoCompanyNeeded()
  @Roles('GM', 'ADMIN')
  @Post('memberships')
  membership(@CurrentActor() actor: Actor, @Body(new ZodPipe(membershipSchema)) b: z.infer<typeof membershipSchema>) {
    return this.org.addMembership(actor, b);
  }

  @Roles('GM', 'ADMIN')
  @Delete('memberships/:id')
  async removeMembership(@CurrentActor() actor: CompanyActor, @Param('id') id: string) {
    await this.org.deactivateMembership(actor.companyId, id);
    return { ok: true };
  }
}

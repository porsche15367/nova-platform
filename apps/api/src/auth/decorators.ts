import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import type { GroupRole, Role } from '@nova/shared';
import type { Actor } from './actor';

export const IS_PUBLIC = 'isPublic';
export const Public = () => SetMetadata(IS_PUBLIC, true);

export const ROLES_KEY = 'roles';
/** Allow only these roles (in the active company) or group roles. CEO is always allowed. */
export const Roles = (...roles: Array<Role | GroupRole>) => SetMetadata(ROLES_KEY, roles);

export const NEEDS_COMPANY = 'needsCompany';
/** The route works on company data, so an active company must be chosen. Default for non-public routes. */
export const NoCompanyNeeded = () => SetMetadata(NEEDS_COMPANY, false);

export const CurrentActor = createParamDecorator((_: unknown, ctx: ExecutionContext): Actor => {
  return ctx.switchToHttp().getRequest().actor;
});

/** Narrow type for routes that require a company. */
export type CompanyActor = Actor & { companyId: string };

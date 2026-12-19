import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { AuthService } from './auth.service';
import { IS_PUBLIC, NEEDS_COMPANY, ROLES_KEY } from './decorators';
import { hasRole } from './actor';

export const SESSION_COOKIE = 'nova_session';

export function tokenFromRequest(req: Request): string | null {
  const auth = req.headers.authorization;
  if (auth?.startsWith('Bearer ')) return auth.slice(7);
  return (req.cookies?.[SESSION_COOKIE] as string | undefined) ?? null;
}

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly auth: AuthService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;

    const req = ctx.switchToHttp().getRequest<Request & { actor?: unknown }>();
    const token = tokenFromRequest(req);
    const actor = token ? await this.auth.resolve(token) : null;
    if (!actor) throw new UnauthorizedException();
    req.actor = actor;

    const needsCompany = this.reflector.getAllAndOverride<boolean>(NEEDS_COMPANY, targets) ?? true;
    if (needsCompany && !actor.companyId) throw new ForbiddenException('Pick a company first');

    const roles = this.reflector.getAllAndOverride<string[]>(ROLES_KEY, targets);
    if (roles?.length && !hasRole(actor, 'CEO', ...(roles as never[]))) {
      throw new ForbiddenException('Your role cannot do this');
    }
    return true;
  }
}

import { CanActivate, ExecutionContext, ForbiddenException, Inject, Injectable } from '@nestjs/common';
import { and, arrayContains, eq } from 'drizzle-orm';
import type { CompanyActor } from '../auth/decorators';
import { DB } from '../common/tokens';
import type { Db } from '../database/db';
import { companies } from '../database/schema';

/** Finance pages answer only in a company that has the finance module. */
@Injectable()
export class FinanceGuard implements CanActivate {
  constructor(@Inject(DB) private readonly db: Db) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const actor = ctx.switchToHttp().getRequest().actor as CompanyActor;
    const [c] = await this.db
      .select({ id: companies.id })
      .from(companies)
      .where(and(eq(companies.id, actor.companyId), arrayContains(companies.modules, ['finance'])));
    if (!c) throw new ForbiddenException('This company does not use the finance module');
    return true;
  }
}

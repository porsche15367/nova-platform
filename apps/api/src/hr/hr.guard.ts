import { CanActivate, ExecutionContext, ForbiddenException, Inject, Injectable } from '@nestjs/common';
import type { CompanyActor } from '../auth/decorators';
import { DB } from '../common/tokens';
import type { Db } from '../database/db';
import { keepsFiles } from './employment';

/** HR pages answer only in a company that has the HR module. */
@Injectable()
export class HrGuard implements CanActivate {
  constructor(@Inject(DB) private readonly db: Db) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const actor = ctx.switchToHttp().getRequest().actor as CompanyActor;
    if (!(await keepsFiles(this.db, actor.companyId))) throw new ForbiddenException('This company does not use the HR module');
    return true;
  }
}

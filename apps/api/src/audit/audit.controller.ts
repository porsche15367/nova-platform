import { Controller, Get, Query } from '@nestjs/common';
import { z } from 'zod';
import { AUDIT_GROUP_KEYS } from '@nova/shared';
import { CurrentActor, Roles, type CompanyActor } from '../auth/decorators';
import { pageQuery } from '../common/page';
import { ZodPipe } from '../common/zod.pipe';
import { AuditService } from './audit.service';

const listSchema = z.object({ group: z.enum(AUDIT_GROUP_KEYS).optional(), q: z.string().max(80).optional(), ...pageQuery });

/** Who changed what. Admins make many of these changes, so only the GM and the CEO read the record. */
@Controller('audit')
export class AuditController {
  constructor(private readonly audit: AuditService) {}

  @Roles('CEO', 'GM')
  @Get()
  list(@CurrentActor() a: CompanyActor, @Query(new ZodPipe(listSchema)) q: z.infer<typeof listSchema>) {
    return this.audit.list(a, q);
  }
}

import { Body, Controller, Get, HttpCode, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { ZodPipe } from '../common/zod.pipe';
import { pageQuery } from '../common/page';
import { CurrentActor, type CompanyActor } from '../auth/decorators';
import { NotificationsService } from './notifications.service';
import { AccessService } from '../leads/access.service';

const listSchema = z.object({
  unread: z.enum(['true', 'false']).optional(),
  urgent: z.enum(['true', 'false']).optional(),
  type: z.string().regex(/^[A-Z_]{2,40}$/).optional(),
  ...pageQuery,
});

@Controller('notifications')
export class NotificationsController {
  constructor(
    private readonly n: NotificationsService,
    private readonly access: AccessService,
  ) {}

  @Get()
  list(@CurrentActor() a: CompanyActor, @Query(new ZodPipe(listSchema)) q: z.infer<typeof listSchema>) {
    return this.n.list(a.userId, a.companyId, {
      unreadOnly: q.unread === 'true',
      urgentOnly: q.urgent === 'true',
      type: q.type,
      limit: q.limit,
      cursor: q.cursor,
      leadScope: this.access.leadScope(a),
    });
  }

  @Post('read')
  async read(
    @CurrentActor() a: CompanyActor,
    @Body(new ZodPipe(z.object({ ids: z.union([z.array(z.string().uuid()), z.literal('all')]) }))) b: { ids: string[] | 'all' },
  ) {
    return { ok: true, ...(await this.n.markRead(a.userId, a.companyId, b.ids)) };
  }

  /** The bell or the page was opened: clear the bell's count. */
  @Post('seen')
  @HttpCode(200)
  async seen(@CurrentActor() a: CompanyActor) {
    return { ok: true, ...(await this.n.markSeen(a.userId, a.companyId)) };
  }
}

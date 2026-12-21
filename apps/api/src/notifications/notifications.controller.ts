import { Body, Controller, Get, HttpCode, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { ZodPipe } from '../common/zod.pipe';
import { CurrentActor, type CompanyActor } from '../auth/decorators';
import { NotificationsService } from './notifications.service';

@Controller('notifications')
export class NotificationsController {
  constructor(private readonly n: NotificationsService) {}

  @Get()
  list(@CurrentActor() a: CompanyActor, @Query('unread') unread?: string, @Query('urgent') urgent?: string, @Query('limit') limit?: string) {
    return this.n.list(a.userId, a.companyId, {
      unreadOnly: unread === 'true',
      urgentOnly: urgent === 'true',
      limit: limit ? Number(limit) : undefined,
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

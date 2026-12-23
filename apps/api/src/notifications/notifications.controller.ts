import { Body, Controller, Get, HttpCode, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { ZodPipe } from '../common/zod.pipe';
import { pageQuery } from '../common/page';
import { CurrentActor, type CompanyActor } from '../auth/decorators';
import { NotificationsService } from './notifications.service';
import { AccessService } from '../leads/access.service';
import { PushService } from './push.service';

const listSchema = z.object({
  unread: z.enum(['true', 'false']).optional(),
  urgent: z.enum(['true', 'false']).optional(),
  type: z.string().regex(/^[A-Z_]{2,40}$/).optional(),
  ...pageQuery,
});

const deviceSchema = z.object({
  token: z.string().regex(/^(Exponent|Expo)PushToken\[[\w-]+\]$/),
  platform: z.enum(['ios', 'android']),
});

@Controller('notifications')
export class NotificationsController {
  constructor(
    private readonly n: NotificationsService,
    private readonly access: AccessService,
    private readonly push: PushService,
  ) {}

  /** A phone signed in: send this person's alerts to it. */
  @Post('devices')
  @HttpCode(200)
  async addDevice(@CurrentActor() a: CompanyActor, @Body(new ZodPipe(deviceSchema)) b: z.infer<typeof deviceSchema>) {
    await this.push.register(a.userId, a.sessionId, b.token, b.platform);
    return { ok: true };
  }

  /** The phone is signing out: stop sending to it. */
  @Post('devices/remove')
  @HttpCode(200)
  async removeDevice(@CurrentActor() a: CompanyActor, @Body(new ZodPipe(deviceSchema.pick({ token: true }))) b: { token: string }) {
    await this.push.unregister(a.userId, b.token);
    return { ok: true };
  }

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

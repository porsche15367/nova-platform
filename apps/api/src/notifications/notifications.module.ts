import { Global, Module } from '@nestjs/common';
import { NotificationsController } from './notifications.controller';
import { NotificationsGateway } from './notifications.gateway';
import { NotificationsService } from './notifications.service';
import { PushService } from './push.service';
import { AccessService } from '../leads/access.service';

@Global()
@Module({
  controllers: [NotificationsController],
  // AccessService is stateless: the list uses it to show a lead's status only to people who can see the lead.
  providers: [NotificationsService, NotificationsGateway, AccessService, PushService],
  exports: [NotificationsService, PushService],
})
export class NotificationsModule {}

/** Worker processes send notifications but don't accept socket connections. */
@Global()
@Module({ providers: [NotificationsService, PushService], exports: [NotificationsService, PushService] })
export class NotificationsSenderModule {}

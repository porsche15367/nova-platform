import { Global, Module } from '@nestjs/common';
import { NotificationsController } from './notifications.controller';
import { NotificationsGateway } from './notifications.gateway';
import { NotificationsService } from './notifications.service';

@Global()
@Module({
  controllers: [NotificationsController],
  providers: [NotificationsService, NotificationsGateway],
  exports: [NotificationsService],
})
export class NotificationsModule {}

/** Worker processes send notifications but don't accept socket connections. */
@Global()
@Module({ providers: [NotificationsService], exports: [NotificationsService] })
export class NotificationsSenderModule {}

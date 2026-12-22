import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module';
import { RedisModule } from '../redis/redis.module';
import { OrgModule } from '../org/org.module';
import { SettingsModule } from '../settings/settings.module';
import { NotificationsSenderModule } from '../notifications/notifications.module';
import { ClockModule } from '../clock/clock.module';
import { BrokerageCoreModule } from '../brokerage.module';
import { ClockWorker } from './clock.worker';
import { RetentionWorker } from './retention.worker';

@Module({
  imports: [DatabaseModule, RedisModule, OrgModule, SettingsModule, NotificationsSenderModule, ClockModule, BrokerageCoreModule],
  providers: [ClockWorker, RetentionWorker],
})
export class WorkerModule {}

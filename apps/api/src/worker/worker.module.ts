import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module';
import { RedisModule } from '../redis/redis.module';
import { OrgModule } from '../org/org.module';
import { SettingsModule } from '../settings/settings.module';
import { NotificationsSenderModule } from '../notifications/notifications.module';
import { ClockModule } from '../clock/clock.module';
import { BrokerageCoreModule } from '../brokerage.module';
import { CollectionsCoreModule } from '../collections/collections.module';
import { FinanceCoreModule } from '../finance/finance.module';
import { HrCoreModule } from '../hr/hr.module';
import { ClockWorker } from './clock.worker';
import { CollectionWorker } from './collection.worker';
import { RetentionWorker } from './retention.worker';
import { BackupService } from '../backup/backup.service';
import { FilesBackupService } from '../backup/files-backup.service';
import { BackupWorker } from './backup.worker';

@Module({
  imports: [DatabaseModule, RedisModule, OrgModule, SettingsModule, NotificationsSenderModule, ClockModule, BrokerageCoreModule, CollectionsCoreModule, FinanceCoreModule, HrCoreModule],
  providers: [ClockWorker, CollectionWorker, RetentionWorker, BackupService, FilesBackupService, BackupWorker],
})
export class WorkerModule {}

import { Module } from '@nestjs/common';
import { DatabaseModule } from './database/database.module';
import { RedisModule } from './redis/redis.module';
import { AuthModule } from './auth/auth.module';
import { AuditModule } from './audit/audit.module';
import { OrgModule } from './org/org.module';
import { SettingsModule } from './settings/settings.module';
import { NotificationsModule } from './notifications/notifications.module';
import { ClockModule } from './clock/clock.module';
import { BrokerageModule } from './brokerage.module';
import { CollectionsModule } from './collections/collections.module';
import { FinanceModule } from './finance/finance.module';
import { HrModule } from './hr/hr.module';
import { HealthController } from './health/health.controller';

@Module({
  imports: [
    DatabaseModule,
    RedisModule,
    AuthModule,
    OrgModule,
    AuditModule,
    SettingsModule,
    NotificationsModule,
    ClockModule,
    BrokerageModule,
    FinanceModule,
    CollectionsModule,
    HrModule,
  ],
  controllers: [HealthController],
})
export class AppModule {}

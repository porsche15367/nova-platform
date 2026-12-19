import { Global, Module } from '@nestjs/common';
import { OrgModule } from '../org/org.module';
import { SettingsController } from './settings.controller';
import { SettingsService } from './settings.service';

@Global()
@Module({ imports: [OrgModule], controllers: [SettingsController], providers: [SettingsService], exports: [SettingsService] })
export class SettingsModule {}

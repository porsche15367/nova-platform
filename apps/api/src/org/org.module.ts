import { Global, Module } from '@nestjs/common';
import { OrgController } from './org.controller';
import { ProfileController } from './profile.controller';
import { ProfileService } from './profile.service';
import { OrgService } from './org.service';

@Global()
@Module({ controllers: [OrgController, ProfileController], providers: [OrgService, ProfileService], exports: [OrgService] })
export class OrgModule {}

import { Global, Module } from '@nestjs/common';
import { OrgController } from './org.controller';
import { ProfileController } from './profile.controller';
import { ProfileService } from './profile.service';
import { OrgService } from './org.service';
import { OrgAdminService } from './org-admin.service';

@Global()
@Module({ controllers: [OrgController, ProfileController], providers: [OrgService, OrgAdminService, ProfileService], exports: [OrgService, OrgAdminService] })
export class OrgModule {}

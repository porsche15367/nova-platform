import { Body, Controller, Get, Param, ParseUUIDPipe, Patch } from '@nestjs/common';
import { z } from 'zod';
import { ZodPipe } from '../common/zod.pipe';
import type { Actor } from '../auth/actor';
import { CurrentActor, NoCompanyNeeded } from '../auth/decorators';
import { ProfileService } from './profile.service';

const ownSchema = z.object({ phone: z.string().trim().max(40).nullish() });

@Controller('profile')
export class ProfileController {
  constructor(private readonly profiles: ProfileService) {}

  @NoCompanyNeeded()
  @Get('me')
  me(@CurrentActor() a: Actor) {
    return this.profiles.profile(a, a.userId);
  }

  @NoCompanyNeeded()
  @Patch('me')
  updateMe(@CurrentActor() a: Actor, @Body(new ZodPipe(ownSchema)) b: z.infer<typeof ownSchema>) {
    return this.profiles.updateOwn(a, b);
  }

  @NoCompanyNeeded()
  @Get(':id')
  one(@CurrentActor() a: Actor, @Param('id', ParseUUIDPipe) id: string) {
    return this.profiles.profile(a, id);
  }
}

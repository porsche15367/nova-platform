import { Controller, Get, Inject } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type Redis from 'ioredis';
import { Public } from '../auth/decorators';
import { DB, REDIS } from '../common/tokens';
import type { Db } from '../database/db';

@Controller('health')
export class HealthController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  @Public()
  @Get()
  async health() {
    await this.db.execute(sql`select 1`);
    await this.redis.ping();
    return { ok: true };
  }
}

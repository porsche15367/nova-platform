import { Global, Inject, Module, OnApplicationShutdown } from '@nestjs/common';
import Redis from 'ioredis';
import { env } from '../config/env';
import { REDIS } from '../common/tokens';
import { LiveSockets } from './live-sockets';

export function createRedis(): Redis {
  return new Redis(env().REDIS_URL, { maxRetriesPerRequest: null });
}

@Global()
@Module({
  providers: [{ provide: REDIS, useFactory: createRedis }, LiveSockets],
  exports: [REDIS, LiveSockets],
})
export class RedisModule implements OnApplicationShutdown {
  constructor(@Inject(REDIS) private readonly redis: Redis) {}
  async onApplicationShutdown() {
    await this.redis.quit().catch(() => undefined);
  }
}

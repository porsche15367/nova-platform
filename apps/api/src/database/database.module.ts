import { Global, Inject, Module, OnApplicationShutdown } from '@nestjs/common';
import type { Pool } from 'pg';
import { env } from '../config/env';
import { DB } from '../common/tokens';
import { createDb } from './db';

const POOL = Symbol('POOL');

@Global()
@Module({
  providers: [
    { provide: 'DB_BUNDLE', useFactory: () => createDb(env().DATABASE_URL) },
    { provide: DB, useFactory: (b: ReturnType<typeof createDb>) => b.db, inject: ['DB_BUNDLE'] },
    { provide: POOL, useFactory: (b: ReturnType<typeof createDb>) => b.pool, inject: ['DB_BUNDLE'] },
  ],
  exports: [DB],
})
export class DatabaseModule implements OnApplicationShutdown {
  constructor(@Inject(POOL) private readonly pool: Pool) {}
  async onApplicationShutdown() {
    await this.pool.end();
  }
}

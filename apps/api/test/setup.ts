import { Client } from 'pg';
import Redis from 'ioredis';
import { runMigrations } from '../src/migrate';
import { resetEnvForTests } from '../src/config/env';

/** Fresh database and Redis for each test file. */
export async function resetInfra() {
  process.env.NODE_ENV = 'test';
  process.env.DATABASE_URL ??= 'postgres://nova:nova@localhost:5432/nova_test';
  process.env.REDIS_URL ??= 'redis://localhost:6379/15';
  process.env.STORAGE_DIR = '/tmp/nova-test-storage';
  process.env.BACKUP_DIR = '/tmp/nova-test-storage-backup';
  resetEnvForTests();
  const c = new Client({ connectionString: process.env.DATABASE_URL });
  await c.connect();
  await c.query('DROP SCHEMA IF EXISTS public CASCADE; DROP SCHEMA IF EXISTS drizzle CASCADE; CREATE SCHEMA public;');
  await c.end();
  await runMigrations(process.env.DATABASE_URL);
  const r = new Redis(process.env.REDIS_URL);
  await r.flushdb();
  await r.quit();
}

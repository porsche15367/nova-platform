import { Client } from 'pg';
import Redis from 'ioredis';
import { sql } from 'drizzle-orm';
import type { Db } from '../src/database/db';
import { employees } from '../src/database/schema';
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

/** An employee file, so the person can get a login and a place in a company that runs HR. Returns its id. */
export async function newEmployee(db: Db, companyId: string, name: string): Promise<string> {
  const [e] = await db
    .insert(employees)
    .values({ companyId, name, number: sql`(select coalesce(max(number), 0) + 1 from employees where company_id = ${companyId})` })
    .returning({ id: employees.id });
  return e.id;
}

import { afterAll, beforeAll, expect, it } from 'vitest';
import { createDb } from '../src/database/db';
import { newestMigration, waitForSchema } from '../src/worker/wait-for-schema';
import { resetInfra } from './setup';

let pool: ReturnType<typeof createDb>['pool'];
beforeAll(async () => {
  await resetInfra();
  pool = createDb(process.env.DATABASE_URL!).pool;
});
afterAll(() => pool.end());

it('holds the worker back until the newest migration is in the database', async () => {
  await waitForSchema(pool, { every: 10 });

  const newest = newestMigration();
  const { rows } = await pool.query('delete from drizzle.__drizzle_migrations where created_at = $1 returning hash', [newest]);
  let ready = false;
  const waiting = waitForSchema(pool, { every: 10 }).then(() => (ready = true));
  await new Promise((r) => setTimeout(r, 150));
  expect(ready).toBe(false);
  await pool.query('insert into drizzle.__drizzle_migrations (hash, created_at) values ($1, $2)', [rows[0].hash, newest]);
  await waiting;
  expect(ready).toBe(true);
});

it('also waits on a database that was never migrated', async () => {
  await pool.query('alter schema drizzle rename to drizzle_away');
  let ready = false;
  const waiting = waitForSchema(pool, { every: 10 }).then(() => (ready = true));
  await new Promise((r) => setTimeout(r, 100));
  expect(ready).toBe(false);
  await pool.query('alter schema drizzle_away rename to drizzle');
  await waiting;
});

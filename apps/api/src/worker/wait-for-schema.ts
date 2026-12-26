import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { Pool } from 'pg';
import { reportError } from '../errors/error-tracking';

/** When this build's newest migration was written, as Drizzle records it. */
export function newestMigration(): number {
  const journal = JSON.parse(readFileSync(path.join(__dirname, '..', '..', 'drizzle', 'meta', '_journal.json'), 'utf8')) as { entries: Array<{ when: number }> };
  return Math.max(...journal.entries.map((e) => e.when));
}

/** Drizzle's table is only missing on a database that was never migrated. */
async function migrated(pool: Pool, to: number): Promise<boolean> {
  try {
    const { rows } = await pool.query('select max(created_at) as at from drizzle.__drizzle_migrations');
    return Number(rows[0].at) >= to;
  } catch (e) {
    if (['42P01', '3F000'].includes((e as { code?: string }).code ?? '')) return false;
    throw e;
  }
}

/**
 * The API's deploy applies the migrations, and Railway starts the worker beside it, often sooner. The worker's jobs
 * need the new tables, so it waits for them. Someone is told once if that takes too long, and the wait goes on.
 */
export async function waitForSchema(pool: Pool, { every = 3_000, tellAfter = 10 * 60_000 } = {}) {
  const to = newestMigration();
  const start = Date.now();
  let told = false;
  while (!(await migrated(pool, to))) {
    if (!told && Date.now() - start >= tellAfter) {
      told = true;
      reportError(new Error('The worker still waits for the database migrations. Did the API deploy fail?'));
    }
    await new Promise((r) => setTimeout(r, every));
  }
}

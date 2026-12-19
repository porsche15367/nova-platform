import path from 'node:path';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { createDb } from './database/db';
import { ensureGroup } from './group';

/** Applies pending SQL migrations, then adds any missing group sectors and companies. Railway runs this before each API deploy. */
export async function runMigrations(url = process.env.DATABASE_URL) {
  if (!url) throw new Error('DATABASE_URL is required');
  const { db, pool } = createDb(url);
  try {
    await migrate(db, { migrationsFolder: path.join(__dirname, '..', 'drizzle') });
    const { added } = await ensureGroup(db);
    if (added) console.log(`Added ${added} group companies`);
  } finally {
    await pool.end();
  }
}

if (require.main === module) {
  runMigrations()
    .then(() => console.log('Migrations applied'))
    .catch((e) => {
      console.error(e);
      process.exit(1);
    });
}

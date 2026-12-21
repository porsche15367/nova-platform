import { eq } from 'drizzle-orm';
import { createDb } from './database/db';
import { users } from './database/schema';
import { hashPassword } from './auth/password';
import { ensureGroup } from './group';

/**
 * Creates the first group CEO login for a real environment, with no demo data (P0-3).
 * Usage: CEO_NAME="…" CEO_EMAIL="…" CEO_PASSWORD="…" node dist/create-ceo.js
 * The password comes only from the environment and is never printed. Refuses if that email already exists.
 */
async function main() {
  const url = process.env.DATABASE_URL;
  const name = process.env.CEO_NAME?.trim();
  const email = process.env.CEO_EMAIL?.trim().toLowerCase();
  const password = process.env.CEO_PASSWORD ?? '';
  if (!url) throw new Error('DATABASE_URL is required');
  if (!name || !email) throw new Error('CEO_NAME and CEO_EMAIL are required');
  if (password.length < 12) throw new Error('CEO_PASSWORD must be at least 12 characters');
  const { db, pool } = createDb(url);
  try {
    await ensureGroup(db);
    const [exists] = await db.select({ id: users.id }).from(users).where(eq(users.email, email));
    if (exists) throw new Error('A login with that email already exists');
    await db.insert(users).values({ name, email, passwordHash: await hashPassword(password), groupRole: 'CEO' });
    console.log(`CEO login created for ${email}`);
  } finally {
    await pool.end();
  }
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});

/** Backups: a dump that restores whole into another database, and never over the live one. */
import { rm } from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client } from 'pg';
import { resetInfra } from './setup';
import { createDb } from '../src/database/db';
import { seedDemo } from '../src/seed';
import { BackupService } from '../src/backup/backup.service';
import { BackupStorage } from '../src/attachments/storage.service';

const TARGET = 'nova_test_restored';
const DAY = 86_400_000;
let backups: BackupService;
let target: string;

async function sql(url: string, q: string) {
  const c = new Client({ connectionString: url });
  await c.connect();
  try {
    return (await c.query(q)).rows;
  } finally {
    await c.end();
  }
}

beforeAll(async () => {
  await rm('/tmp/nova-test-storage-backup/backups', { recursive: true, force: true });
  await resetInfra();
  const { db, pool } = createDb(process.env.DATABASE_URL!);
  await seedDemo(db, 'backup-password-123');
  await pool.end();
  backups = new BackupService();
  const u = new URL(process.env.DATABASE_URL!);
  u.pathname = `/${TARGET}`;
  target = u.toString();
  await sql(process.env.DATABASE_URL!, `drop database if exists ${TARGET} with (force)`);
  await sql(process.env.DATABASE_URL!, `create database ${TARGET}`);
});

afterAll(async () => {
  await sql(process.env.DATABASE_URL!, `drop database if exists ${TARGET} with (force)`);
});

describe('database backups', () => {
  it('saves a backup, checks it by restoring it, and leaves no scratch database behind', async () => {
    const b = await backups.run();
    expect(b.checkedAt).not.toBeNull();
    expect(b.rows['public.users']).toBeGreaterThan(10);
    expect(b.triggers).toBeGreaterThan(0);
    expect(await backups.list()).toEqual([b.key]);
    expect(
      await sql(process.env.DATABASE_URL!, `select 1 from pg_database where datname = 'nova_restore_check'`),
    ).toEqual([]);
  });

  it('refuses the live database, whose data stays', async () => {
    const [key] = await backups.list();
    await expect(backups.restore(key, process.env.DATABASE_URL!)).rejects.toThrow('live database');
    expect(await sql(process.env.DATABASE_URL!, 'select count(*)::int n from users')).toEqual([
      { n: (await backups.info(key)).rows['public.users'] },
    ]);
  });

  it('restores into an empty database with the history rules still on, and refuses one that has tables', async () => {
    const [key] = await backups.list();
    await backups.restore(key, target);
    const q = `select count(*)::int n, min(email) e from users`;
    expect(await sql(target, q)).toEqual(await sql(process.env.DATABASE_URL!, q));
    expect(
      await sql(
        target,
        `select 1 from pg_trigger where tgrelid = 'lead_events'::regclass and not tgisinternal limit 1`,
      ),
    ).toHaveLength(1);
    await expect(backups.restore(key, target)).rejects.toThrow('already has tables');
  });

  it('fails the check when the restored copy differs from what was backed up', async () => {
    const storage = new BackupStorage();
    const [key] = await backups.list();
    const info = await backups.info(key);
    const bad = { ...info, rows: { ...info.rows, 'public.users': 9999 } };
    await storage.put(key.replace('.dump', '.json'), Buffer.from(JSON.stringify(bad)), 'application/json');
    await sql(process.env.DATABASE_URL!, `drop database ${TARGET} with (force)`);
    await sql(process.env.DATABASE_URL!, `create database ${TARGET}`);
    await expect(backups.restore(key, target)).rejects.toThrow('public.users');
  });

  it('deletes old backups but always keeps the newest seven, and ignores a dump that never finished', async () => {
    const storage = new BackupStorage();
    for (const k of await storage.list('backups')) await storage.remove(k);
    const now = new Date('2027-06-01T00:00:00Z');
    const put = async (daysAgo: number) => {
      const at = new Date(now.getTime() - daysAgo * DAY).toISOString();
      const key = `backups/${at.replace(/[:.]/g, '-')}.dump`;
      await storage.put(key, Buffer.from('x'), 'application/octet-stream');
      await storage.put(
        key.replace('.dump', '.json'),
        Buffer.from(JSON.stringify({ key, at })),
        'application/json',
      );
    };
    for (const d of [50, 45, 40, 39, 38, 37, 36, 35, 34]) await put(d);
    await storage.put('backups/2027-05-31T00-00-00-000Z.dump', Buffer.from('x'), 'application/octet-stream');
    expect(await backups.prune(now)).toBe(2);
    expect(await backups.list()).toHaveLength(7);
    expect((await backups.lastAt())!.getTime()).toBe(now.getTime() - 34 * DAY);
  });
});

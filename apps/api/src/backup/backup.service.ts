import { Injectable, Logger } from '@nestjs/common';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Client } from 'pg';
import { env } from '../config/env';
import { BackupStorage } from '../attachments/storage.service';

const FOLDER = 'backups';
/** However old they are, the newest few always stay, so a long outage never ends with no backup at all. */
const ALWAYS_KEEP = 7;
/** The scratch database for the restore check. Only ever created, checked and dropped here. */
const CHECK_DB = 'nova_restore_check';
/** The check needs room for a second copy on the database's disk, so past this size it is left to a person. */
const CHECK_MAX_BYTES = 1024 ** 3;

/** Written beside each dump once the upload is complete: a dump without one is not a backup. */
export interface BackupInfo {
  key: string;
  at: string;
  bytes: number;
  /** Rows per table at the moment of the backup, to compare a restore against. */
  rows: Record<string, number>;
  /** The history and finance rules live in triggers, so a restore without them is not good. */
  triggers: number;
  /** When a restore of this file into a scratch database matched. Null if it wasn't checked. */
  checkedAt: string | null;
}

/** Database backups: a pg_dump into private storage, a restore check, and restoring into another database. */
@Injectable()
export class BackupService {
  private readonly log = new Logger('Backup');
  private readonly storage = new BackupStorage();

  /** Takes a backup, then proves it by restoring it into a scratch database. */
  async run(now = new Date()): Promise<BackupInfo> {
    const url = env().DATABASE_URL;
    const key = `${FOLDER}/${now.toISOString().replace(/[:.]/g, '-')}.dump`;
    const { info, size } = await inTempDir(async (dir) => {
      const file = path.join(dir, 'db.dump');
      const { rows, triggers, size } = await withClient(url, async (c) => {
        // The counts and the dump read the same snapshot, so people can keep working while it runs.
        await c.query('begin isolation level repeatable read read only');
        const snapshot = (await c.query('select pg_export_snapshot() s')).rows[0].s as string;
        const inside = await contents(c);
        const size = Number((await c.query('select pg_database_size(current_database()) n')).rows[0].n);
        await pg('pg_dump', url, [
          '--format=custom',
          '--no-owner',
          '--no-acl',
          `--snapshot=${snapshot}`,
          `--file=${file}`,
        ]);
        await c.query('commit');
        return { ...inside, size };
      });
      await this.storage.putFile(key, file, 'application/octet-stream');
      const info: BackupInfo = {
        key,
        at: now.toISOString(),
        bytes: (await stat(file)).size,
        rows,
        triggers,
        checkedAt: null,
      };
      await this.saveInfo(info);
      return { info, size };
    });
    if (size > CHECK_MAX_BYTES) {
      this.log.warn(`${key}: saved, but the database is too big for the automatic restore check`);
      return info;
    }
    await this.check(info);
    info.checkedAt = new Date().toISOString();
    await this.saveInfo(info);
    return info;
  }

  /** Every complete backup, oldest first. */
  async list(): Promise<string[]> {
    const keys = new Set(await this.storage.list(FOLDER));
    return [...keys].filter((k) => k.endsWith('.dump') && keys.has(infoKey(k)));
  }

  async lastAt(): Promise<Date | null> {
    const last = (await this.list()).at(-1);
    return last ? new Date((await this.info(last)).at) : null;
  }

  async info(key: string): Promise<BackupInfo> {
    return inTempDir(async (dir) => {
      const file = path.join(dir, 'info.json');
      await this.storage.getFile(infoKey(key), file);
      return JSON.parse(await readFile(file, 'utf8')) as BackupInfo;
    });
  }

  /** Restores a backup into another, empty database and checks everything arrived. Never touches the live one. */
  async restore(key: string, targetUrl: string): Promise<BackupInfo> {
    const info = await this.info(key);
    const live = await withClient(env().DATABASE_URL, databaseId).catch(() => null);
    await withClient(targetUrl, async (c) => {
      if (live && (await databaseId(c)) === live)
        throw new Error('That is the live database. Restore into a new, empty one');
      const { rows } = await c.query(
        `select 1 from pg_tables where schemaname in ('public', 'drizzle') limit 1`,
      );
      if (rows.length) throw new Error('That database already has tables. Restore into a new, empty one');
    });
    await inTempDir(async (dir) => {
      const file = path.join(dir, 'db.dump');
      await this.storage.getFile(key, file);
      await pg('pg_restore', targetUrl, [
        '--no-owner',
        '--no-acl',
        '--exit-on-error',
        '--single-transaction',
        `--dbname=${new URL(targetUrl).pathname.slice(1)}`,
        file,
      ]);
    });
    const got = await withClient(targetUrl, contents);
    const wrong = differences(info, got);
    if (wrong.length) throw new Error(`The restored copy does not match the backup: ${wrong.join(', ')}`);
    return info;
  }

  /** Deletes backups past their keep time. Returns how many went. */
  async prune(now = new Date()): Promise<number> {
    const before = now.getTime() - env().BACKUP_KEEP_DAYS * 86_400_000;
    let gone = 0;
    for (const key of (await this.list()).slice(0, -ALWAYS_KEEP)) {
      if (Date.parse((await this.info(key)).at) >= before) continue;
      // The dump first: if this stops halfway, what is left is not mistaken for a backup.
      await this.storage.remove(key);
      await this.storage.remove(infoKey(key));
      gone++;
    }
    return gone;
  }

  private async check(info: BackupInfo) {
    const url = env().DATABASE_URL;
    const scratch = new URL(url);
    if (scratch.pathname === `/${CHECK_DB}`)
      throw new Error('The live database has the name of the scratch one');
    scratch.pathname = `/${CHECK_DB}`;
    const drop = () => withClient(url, (c) => c.query(`drop database if exists ${CHECK_DB} with (force)`));
    await drop();
    await withClient(url, (c) => c.query(`create database ${CHECK_DB} template template0`));
    try {
      await this.restore(info.key, scratch.toString());
    } finally {
      await drop();
    }
  }

  private saveInfo(info: BackupInfo) {
    return this.storage.put(
      infoKey(info.key),
      Buffer.from(JSON.stringify(info, null, 2)),
      'application/json',
    );
  }
}

const infoKey = (key: string) => key.replace(/\.dump$/, '.json');

function differences(want: BackupInfo, got: Pick<BackupInfo, 'rows' | 'triggers'>): string[] {
  const names = [...new Set([...Object.keys(want.rows), ...Object.keys(got.rows)])];
  const out = names
    .filter((n) => want.rows[n] !== got.rows[n])
    .map((n) => `${n} has ${got.rows[n] ?? 'no'} rows, not ${want.rows[n] ?? 'any'}`);
  if (want.triggers !== got.triggers) out.push(`${got.triggers} triggers, not ${want.triggers}`);
  return out;
}

async function contents(c: Client): Promise<Pick<BackupInfo, 'rows' | 'triggers'>> {
  const tables = await c.query<{ name: string }>(
    `select format('%I.%I', schemaname, tablename) as name from pg_tables where schemaname in ('public', 'drizzle') order by 1`,
  );
  const rows: Record<string, number> = {};
  for (const { name } of tables.rows)
    rows[name] = Number((await c.query(`select count(*) n from ${name}`)).rows[0].n);
  const t = await c.query('select count(*) n from pg_trigger where not tgisinternal');
  return { rows, triggers: Number(t.rows[0].n) };
}

/** Tells two databases apart whatever address they were reached by. */
async function databaseId(c: Client): Promise<string> {
  const { rows } = await c.query(
    `select (select system_identifier from pg_control_system())::text || '/' || (select oid from pg_database where datname = current_database())::text as id`,
  );
  return rows[0].id as string;
}

export async function withClient<T>(url: string, run: (c: Client) => Promise<T>): Promise<T> {
  const c = new Client({ connectionString: url });
  await c.connect();
  try {
    return await run(c);
  } finally {
    await c.end();
  }
}

export async function inTempDir<T>(run: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(path.join(tmpdir(), 'nova-backup-'));
  try {
    return await run(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Runs a Postgres tool. The password goes through the environment, so it never shows in the process list. */
function pg(tool: 'pg_dump' | 'pg_restore', url: string, args: string[]): Promise<void> {
  const u = new URL(url);
  const ssl = u.searchParams.get('sslmode');
  return new Promise((resolve, reject) => {
    const p = spawn(tool, args, {
      stdio: ['ignore', 'ignore', 'pipe'],
      env: {
        ...process.env,
        PGHOST: u.hostname,
        PGPORT: u.port || '5432',
        PGUSER: decodeURIComponent(u.username),
        PGPASSWORD: decodeURIComponent(u.password),
        PGDATABASE: u.pathname.slice(1),
        ...(ssl ? { PGSSLMODE: ssl } : {}),
      },
    });
    let err = '';
    p.stderr.on('data', (d: Buffer) => (err = (err + d.toString()).slice(-2000)));
    p.on('error', reject);
    p.on('close', (code) =>
      code === 0 ? resolve() : reject(new Error(`${tool} failed (${code}): ${err.trim()}`)),
    );
  });
}

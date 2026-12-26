import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { env } from '../config/env';
import { BackupStorage, StorageService } from '../attachments/storage.service';
import { inTempDir, withClient } from './backup.service';

const FOLDER = 'files';
/** How many older copies the daily check reads in full, picked at random. */
const SAMPLE = 25;
const copyKey = (key: string) => `${FOLDER}/${key}`;

interface StoredFile {
  id: string;
  key: string;
  type: string;
  size: number;
}

/**
 * A second copy of every uploaded contract page and employee paper, in the backup storage. The database says which files should exist.
 * Copies are never overwritten or deleted here, so losing or damaging an original can't spread to its copy.
 */
@Injectable()
export class FilesBackupService {
  private readonly main = new StorageService();
  private readonly backup = new BackupStorage();

  /** Off until there is a separate place to copy to. */
  get on(): boolean {
    return this.backup.separate;
  }

  /** Copies pages that have no copy yet and reads each copy back. One bad page doesn't stop the rest. Returns how many were copied. */
  async copyNew(): Promise<number> {
    this.assertOn();
    const [files, copies] = await Promise.all([this.files(), this.copies()]);
    const failed: string[] = [];
    let copied = 0;
    for (const f of files) {
      if (copies.has(copyKey(f.key))) continue;
      try {
        await move(this.main, f.key, this.backup, copyKey(f.key), f);
        copied++;
      } catch (e) {
        failed.push(`${f.id} (${(e as Error).message})`);
      }
    }
    if (failed.length) throw new Error(problem('could not be copied', failed));
    return copied;
  }

  /** Checks that every page has both copies, and reads a random few in full to compare them. */
  async check(): Promise<{ total: number; compared: number }> {
    this.assertOn();
    const files = await this.files();
    const [originals, copies] = await Promise.all([this.originals(files), this.copies()]);
    const bad: string[] = [];
    const whole: StoredFile[] = [];
    for (const f of files) {
      if (!originals.has(f.key)) bad.push(`${f.id} (the original is missing)`);
      else if (!copies.has(copyKey(f.key))) bad.push(`${f.id} (the copy is missing)`);
      else whole.push(f);
    }
    const sample = pick(whole, SAMPLE);
    for (const f of sample) {
      const same = await inTempDir(async (dir) => {
        const [a, b] = [path.join(dir, 'a'), path.join(dir, 'b')];
        await Promise.all([this.main.getFile(f.key, a), this.backup.getFile(copyKey(f.key), b)]);
        return (await sha256(a)) === (await sha256(b));
      });
      if (!same) bad.push(`${f.id} (the two copies differ)`);
    }
    if (bad.length) throw new Error(problem('need attention', bad));
    return { total: files.length, compared: sample.length };
  }

  /** Puts pages missing from the main storage back from their copies. Never replaces one that is there. */
  async restoreMissing(): Promise<number> {
    this.assertOn();
    const files = await this.files();
    const originals = await this.originals(files);
    const failed: string[] = [];
    let restored = 0;
    for (const f of files) {
      if (originals.has(f.key)) continue;
      try {
        await move(this.backup, copyKey(f.key), this.main, f.key, f);
        restored++;
      } catch (e) {
        failed.push(`${f.id} (${(e as Error).message})`);
      }
    }
    if (failed.length) throw new Error(`Put back ${restored}. ${problem('could not be put back', failed)}`);
    return restored;
  }

  private assertOn() {
    if (!this.on) throw new Error('Set BACKUP_S3_BUCKET to a second bucket first');
  }

  private async files(): Promise<StoredFile[]> {
    return withClient(env().DATABASE_URL, async (c) => {
      const { rows } = await c.query<StoredFile>(
        `select id, storage_key as key, mime_type as type, size, created_at from attachments
         union all select id, storage_key, mime_type, size, created_at from employee_documents
         union all select id, paper_key, paper_type, paper_size, created_at from leave_requests where paper_key is not null order by created_at, id`,
      );
      return rows;
    });
  }

  private async copies() {
    return new Set(await this.backup.list(FOLDER));
  }

  /** Files sit under their company's id, so only those folders are listed. */
  private async originals(files: StoredFile[]) {
    const folders = [...new Set(files.map((f) => f.key.split('/')[0]))];
    return new Set((await Promise.all(folders.map((d) => this.main.list(d)))).flat());
  }
}

/** Copies one file and proves it: the size the database knows, then the same content read back. */
async function move(from: StorageService, fromKey: string, to: StorageService, toKey: string, f: StoredFile) {
  await inTempDir(async (dir) => {
    const [file, back] = [path.join(dir, 'file'), path.join(dir, 'back')];
    await from.getFile(fromKey, file);
    const { size } = await stat(file);
    if (size !== f.size) throw new Error(`it has ${size} bytes, not ${f.size}`);
    await to.putFile(toKey, file, f.type);
    await to.getFile(toKey, back);
    if ((await sha256(file)) !== (await sha256(back))) {
      // Not left in place, or the next run would take it for a good one.
      await to.remove(toKey);
      throw new Error('it did not read back the same');
    }
  });
}

async function sha256(file: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

function pick<T>(from: T[], n: number): T[] {
  const left = [...from];
  const out: T[] = [];
  while (out.length < n && left.length) out.push(left.splice(Math.floor(Math.random() * left.length), 1)[0]);
  return out;
}

/** Ids only: file names can hold a client's name. */
function problem(what: string, list: string[]): string {
  const more = list.length > 5 ? ` and ${list.length - 5} more` : '';
  return `${list.length} files ${what}: ${list.slice(0, 5).join(', ')}${more}`;
}

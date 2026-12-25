/** Contract pages: a second copy of each, proved by reading it back, and used to put lost pages back. */
import { rm } from 'node:fs/promises';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import type { Pool } from 'pg';
import { resetInfra } from './setup';
import { createDb, type Db } from '../src/database/db';
import { attachments } from '../src/database/schema';
import { seedDemo } from '../src/seed';
import { BackupStorage, StorageService } from '../src/attachments/storage.service';
import { FilesBackupService } from '../src/backup/files-backup.service';

let db: Db;
let pool: Pool;
let seed: Awaited<ReturnType<typeof seedDemo>> & { skipped: false };
let n = 0;
const main = new StorageService();
const backup = new BackupStorage();
const files = new FilesBackupService();

async function page(body = `page ${++n}`) {
  const key = `${seed.companyId}/contracts/${++n}`;
  await main.put(key, Buffer.from(body), 'application/pdf');
  await db.insert(attachments).values({
    companyId: seed.companyId,
    storageKey: key,
    fileName: 'Mona Adel contract.pdf',
    mimeType: 'application/pdf',
    size: Buffer.byteLength(body),
    uploadedBy: seed.users['youssef@nova.test'],
  });
  return key;
}
const copies = () => backup.list('files');

beforeAll(async () => {
  await resetInfra();
  ({ db, pool } = createDb(process.env.DATABASE_URL!));
  seed = (await seedDemo(db, 'files-password-123')) as typeof seed;
});
beforeEach(async () => {
  await db.delete(attachments);
  await rm(`/tmp/nova-test-storage/${seed.companyId}`, { recursive: true, force: true });
  await rm('/tmp/nova-test-storage-backup/files', { recursive: true, force: true });
});
afterAll(async () => {
  await pool?.end();
});

it('copies each page once, and the check passes', async () => {
  await page();
  await page();
  expect(await files.copyNew()).toBe(2);
  expect(await files.copyNew()).toBe(0);
  await page();
  expect(await files.copyNew()).toBe(1);
  expect(await files.check()).toEqual({ total: 3, compared: 3 });
});

it('puts a lost page back, and leaves the ones that are there', async () => {
  const [lost, kept] = [await page('lost page'), await page('kept page')];
  await files.copyNew();
  await main.remove(lost);
  await main.put(kept, Buffer.from('newer page'), 'application/pdf');
  await expect(files.check()).rejects.toThrow('the original is missing');
  expect(await files.restoreMissing()).toBe(1);
  await expect(files.check()).rejects.toThrow('1 contract pages need attention');
  await main.remove(kept);
  expect(await files.restoreMissing()).toBe(1);
  expect(await files.check()).toEqual({ total: 2, compared: 2 });
});

it('notices a damaged copy', async () => {
  const key = await page('right page');
  await files.copyNew();
  await backup.put(`files/${key}`, Buffer.from('wrong page'), 'application/pdf');
  await expect(files.check()).rejects.toThrow('the two copies differ');
});

it('one bad page does not stop the others, and the error names no client', async () => {
  const gone = await page();
  await main.remove(gone);
  const cut = await page('whole page');
  await main.put(cut, Buffer.from('who'), 'application/pdf');
  const good = await page();
  const error = await files.copyNew().then(
    () => null,
    (e: Error) => e.message,
  );
  expect(error).toContain('2 contract pages could not be copied');
  expect(error).not.toContain('Mona');
  expect(await copies()).toEqual([`files/${good}`]);
});

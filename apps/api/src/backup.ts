import { BackupService } from './backup/backup.service';
import { FilesBackupService } from './backup/files-backup.service';

/**
 * Database backups by hand. See docs/backups.md.
 *   node dist/backup.js now                  take a backup and check it restores
 *   node dist/backup.js list                 the backups in storage
 *   node dist/backup.js restore <key|latest> into the empty database in RESTORE_DATABASE_URL
 *   node dist/backup.js files                copy new contract pages and check the copies
 *   node dist/backup.js restore-files        put missing contract pages back from their copies
 */
async function main() {
  const [cmd, which] = process.argv.slice(2);
  const backups = new BackupService();
  if (cmd === 'now') {
    const b = await backups.run();
    console.log(
      `Saved ${b.key} (${b.bytes} bytes). ${b.checkedAt ? 'Restore check passed' : 'Not checked: the database is too big'}`,
    );
  } else if (cmd === 'list') {
    for (const key of await backups.list()) {
      const b = await backups.info(key);
      console.log(`${b.key}  ${b.bytes} bytes  ${b.checkedAt ? 'restore checked' : 'NOT CHECKED'}`);
    }
  } else if (cmd === 'restore' && which) {
    const target = process.env.RESTORE_DATABASE_URL;
    if (!target) throw new Error('RESTORE_DATABASE_URL is required: a new, empty database');
    const key = which === 'latest' ? (await backups.list()).at(-1) : which;
    if (!key) throw new Error('There are no backups');
    const b = await backups.restore(key, target);
    console.log(`Restored ${b.key}, taken ${b.at}. ${Object.keys(b.rows).length} tables match`);
  } else if (cmd === 'files') {
    const files = new FilesBackupService();
    const n = await files.copyNew();
    const c = await files.check();
    console.log(
      `Copied ${n} new pages. All ${c.total} have both copies; ${c.compared} compared and identical`,
    );
  } else if (cmd === 'restore-files') {
    console.log(`Put back ${await new FilesBackupService().restoreMissing()} missing pages`);
  } else {
    throw new Error('Usage: backup.js now | list | restore <key|latest> | files | restore-files');
  }
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});

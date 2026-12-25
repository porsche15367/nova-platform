import { randomUUID } from 'node:crypto';
import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { BackupService } from '../backup/backup.service';
import { FilesBackupService } from '../backup/files-backup.service';
import { env } from '../config/env';
import { reportError } from '../errors/error-tracking';
import { createRedis } from '../redis/redis.module';

const CHECK_EVERY_MS = 15 * 60_000;
/** A little under a day, so the backup doesn't creep later each night. */
const DUE_AFTER_MS = 23.75 * 60 * 60_000;
const LOCK = 'lock:db-backup';
/** Longer than a backup should ever take, so a crashed worker's lock still runs out. */
const LOCK_MS = 60 * 60_000;

/** Copies new contract pages every few minutes, and backs up the database once a day. What is due is read from storage, so a restart neither skips nor repeats one. */
@Injectable()
export class BackupWorker implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly log = new Logger('BackupWorker');
  private timer?: ReturnType<typeof setInterval>;
  private readonly redis = createRedis();

  constructor(
    private readonly backups: BackupService,
    private readonly files: FilesBackupService,
  ) {}

  onApplicationBootstrap() {
    if (!env().BACKUP_ENABLED) return;
    this.timer = setInterval(() => void this.run(), CHECK_EVERY_MS);
    void this.run();
  }

  async run(now = new Date()) {
    const token = randomUUID();
    let held = false;
    try {
      held = (await this.redis.set(LOCK, token, 'PX', LOCK_MS, 'NX')) === 'OK';
      if (!held) return;
      // Apart from each other, so trouble with one never stops the other.
      await this.step('Contract page copy', () => this.copyFiles());
      await this.step('Backup', () => this.daily(now));
    } catch (e) {
      this.log.error(`Backup run failed: ${(e as Error).message}`);
      reportError(e, { job: 'backup' });
    } finally {
      // Release only our own lock.
      if (held) {
        await this.redis
          .eval(
            "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end",
            1,
            LOCK,
            token,
          )
          .catch(() => undefined);
      }
    }
  }

  private async step(name: string, work: () => Promise<void>) {
    try {
      await work();
    } catch (e) {
      this.log.error(`${name} failed: ${(e as Error).message}`);
      reportError(e, { job: name });
    }
  }

  /** Every run: new contract pages get their second copy within minutes of being uploaded. */
  private async copyFiles() {
    if (!this.files.on) return;
    const n = await this.files.copyNew();
    if (n)
      this.log.log(`Copied ${n} contract pages to the backup storage and read each one back: all matched`);
  }

  private async daily(now: Date) {
    const last = await this.backups.lastAt();
    if (last && now.getTime() - last.getTime() < DUE_AFTER_MS) return;
    const b = await this.backups.run(now);
    const rows = Object.values(b.rows).reduce((a, n) => a + n, 0);
    this.log.log(
      `Backup saved: ${b.key}, ${b.bytes} bytes, ${Object.keys(b.rows).length} tables, ${rows} rows. ` +
        (b.checkedAt ? 'Restored into a scratch database and everything matched' : 'Not checked'),
    );
    const gone = await this.backups.prune(now);
    if (gone) this.log.log(`Deleted ${gone} old backups`);
    if (!this.files.on) {
      this.log.warn('Contract pages have no second copy: BACKUP_S3_BUCKET is not set');
      return;
    }
    await this.step('Contract page check', async () => {
      const c = await this.files.check();
      this.log.log(
        `Contract pages checked: all ${c.total} have both copies, and ${c.compared} picked at random are identical`,
      );
    });
  }

  async onApplicationShutdown() {
    clearInterval(this.timer);
    await this.redis.quit().catch(() => undefined);
  }
}

import { randomUUID } from 'node:crypto';
import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { BackupService } from '../backup/backup.service';
import { env } from '../config/env';
import { reportError } from '../errors/error-tracking';
import { createRedis } from '../redis/redis.module';

const CHECK_EVERY_MS = 15 * 60_000;
/** A little under a day, so the backup doesn't creep later each night. */
const DUE_AFTER_MS = 23.75 * 60 * 60_000;
const LOCK = 'lock:db-backup';
/** Longer than a backup should ever take, so a crashed worker's lock still runs out. */
const LOCK_MS = 60 * 60_000;

/** Backs up the database once a day. What is due is read from storage, so a restart neither skips nor repeats one. */
@Injectable()
export class BackupWorker implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly log = new Logger('BackupWorker');
  private timer?: ReturnType<typeof setInterval>;
  private readonly redis = createRedis();

  constructor(private readonly backups: BackupService) {}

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
    } catch (e) {
      this.log.error(`Backup failed: ${(e as Error).message}`);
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

  async onApplicationShutdown() {
    clearInterval(this.timer);
    await this.redis.quit().catch(() => undefined);
  }
}

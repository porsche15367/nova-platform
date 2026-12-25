import { randomUUID } from 'node:crypto';
import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { reportError } from '../errors/error-tracking';
import { createRedis } from '../redis/redis.module';
import { NotificationsService } from '../notifications/notifications.service';

const CHECK_EVERY_MS = 60 * 60_000;
const PRUNE_LOCK = 'lock:notifications-prune';
/** The lock is never released: holding it for most of a day makes the cleanup run about once a day across replicas. */
const PRUNE_LOCK_MS = 20 * 60 * 60_000;

/** Once a day, deletes alerts past their keep time (see NOTIFICATION_RETENTION). */
@Injectable()
export class RetentionWorker implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly log = new Logger('RetentionWorker');
  private timer?: ReturnType<typeof setInterval>;
  private readonly redis = createRedis();

  constructor(private readonly notifications: NotificationsService) {}

  onApplicationBootstrap() {
    this.timer = setInterval(() => void this.run(), CHECK_EVERY_MS);
    void this.run();
  }

  async run() {
    const token = randomUUID();
    let held = false;
    try {
      held = (await this.redis.set(PRUNE_LOCK, token, 'PX', PRUNE_LOCK_MS, 'NX')) === 'OK';
      if (!held) return;
      const n = await this.notifications.prune();
      this.log.log(`Pruned ${n} old notifications`);
    } catch (e) {
      this.log.error(`Notification cleanup failed: ${(e as Error).message}`);
      reportError(e, { job: 'notification-cleanup' });
      // Let the next hourly try run instead of waiting out the day; release only our own lock.
      if (held) {
        await this.redis
          .eval("if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end", 1, PRUNE_LOCK, token)
          .catch(() => undefined);
      }
    }
  }

  async onApplicationShutdown() {
    clearInterval(this.timer);
    await this.redis.quit().catch(() => undefined);
  }
}

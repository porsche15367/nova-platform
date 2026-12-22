import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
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
    try {
      const got = await this.redis.set(PRUNE_LOCK, String(Date.now()), 'PX', PRUNE_LOCK_MS, 'NX');
      if (got !== 'OK') return;
      const n = await this.notifications.prune();
      this.log.log(`Pruned ${n} old notifications`);
    } catch (e) {
      this.log.error(`Notification cleanup failed: ${(e as Error).message}`);
    }
  }

  async onApplicationShutdown() {
    clearInterval(this.timer);
    await this.redis.quit().catch(() => undefined);
  }
}

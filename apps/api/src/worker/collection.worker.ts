import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { CollectionReminders } from '../collections/reminders.service';

const EVERY_MS = 60_000;

/** Every minute, rings the collection reminders that have come due. Each one is claimed in the database, so replicas don't repeat it. */
@Injectable()
export class CollectionWorker implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly log = new Logger('CollectionWorker');
  private timer?: ReturnType<typeof setInterval>;
  private busy = false;

  constructor(private readonly reminders: CollectionReminders) {}

  onApplicationBootstrap() {
    this.timer = setInterval(() => void this.run(), EVERY_MS);
    void this.run();
  }

  async run() {
    if (this.busy) return;
    this.busy = true;
    try {
      await this.reminders.sweep();
    } catch (e) {
      this.log.error(`Collection reminders failed: ${(e as Error).message}`);
    } finally {
      this.busy = false;
    }
  }

  onApplicationShutdown() {
    clearInterval(this.timer);
  }
}

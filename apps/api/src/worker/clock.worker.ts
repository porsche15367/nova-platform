import { randomUUID } from 'node:crypto';
import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { Worker, type Job } from 'bullmq';
import { createRedis } from '../redis/redis.module';
import { reportError } from '../errors/error-tracking';
import { CLOCK_QUEUE } from '../clock/clock.queue';
import { EscalationService } from '../leads/escalation.service';

const SWEEP_EVERY_MS = 60_000;
const SWEEP_LOCK = 'lock:clock-sweep';
/** Longer than a sweep should ever take, so a crashed worker's lock still runs out. */
const SWEEP_LOCK_MS = 5 * 60_000;

/** Runs the delayed jobs: clock expiry, auto-switch, callback reminders and missed-callback alerts. */
@Injectable()
export class ClockWorker implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly log = new Logger('ClockWorker');
  private worker?: Worker;
  private sweeper?: ReturnType<typeof setInterval>;
  private sweeping = false;
  private readonly connection = createRedis();
  /** Plain commands (the sweep lock) on their own connection, apart from BullMQ's blocking one. */
  private readonly redis = createRedis();

  constructor(private readonly escalation: EscalationService) {}

  async onApplicationBootstrap() {
    this.worker = new Worker(CLOCK_QUEUE, (job) => this.handle(job), { connection: this.connection, concurrency: 10 });
    this.worker.on('failed', (job, err) => {
      this.log.error(`${job?.name} ${job?.id} failed: ${err.message}`);
      reportError(err, { job: job?.name, leadId: job?.data?.leadId });
    });
    await this.escalation.recover();
    // Safety net for jobs lost between a commit and Redis: every minute, do whatever is overdue.
    this.sweeper = setInterval(() => void this.sweep(), SWEEP_EVERY_MS);
    this.log.log('Clock worker started');
  }

  async sweep() {
    if (this.sweeping) return;
    this.sweeping = true;
    // One sweep at a time across every worker replica, so a callback alert can't go out twice.
    const token = randomUUID();
    try {
      const got = await this.redis.set(SWEEP_LOCK, token, 'PX', SWEEP_LOCK_MS, 'NX');
      if (got !== 'OK') return;
      await this.escalation.sweep();
    } catch (e) {
      this.log.error(`Sweep failed: ${(e as Error).message}`);
      reportError(e, { job: 'clock-sweep' });
    } finally {
      // Release only our own lock.
      await this.redis
        .eval("if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end", 1, SWEEP_LOCK, token)
        .catch(() => undefined);
      this.sweeping = false;
    }
  }

  async onApplicationShutdown() {
    clearInterval(this.sweeper);
    await this.worker?.close();
    await this.connection.quit().catch(() => undefined);
    await this.redis.quit().catch(() => undefined);
  }

  async handle(job: Job) {
    switch (job.name) {
      case 'expire':
        return this.escalation.expire(job.data.leadId, job.data.seq);
      case 'auto-switch':
        return this.escalation.autoSwitch(job.data.leadId, job.data.seq, job.data.level);
      case 'callback-due':
        return this.escalation.callbackDue(job.data.leadId, job.data.actionId);
      case 'callback-missed':
        return this.escalation.callbackMissed(job.data.leadId, job.data.actionId);
      default:
        this.log.warn(`Unknown job ${job.name}`);
    }
  }
}

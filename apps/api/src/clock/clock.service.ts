import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { Queue } from 'bullmq';
import { createRedis } from '../redis/redis.module';
import { CLOCK_QUEUE, jobId } from './clock.queue';

/**
 * Schedules one delayed job per hand-off. Nothing scans the database on a loop:
 * when the holder acts or the lead moves, the job is removed, and if it fires anyway
 * the worker sees the lead's clock number changed and does nothing.
 */
@Injectable()
export class ClockService implements OnModuleDestroy {
  private readonly connection = createRedis();
  readonly queue = new Queue(CLOCK_QUEUE, {
    connection: this.connection,
    defaultJobOptions: { removeOnComplete: 1000, removeOnFail: 5000, attempts: 3, backoff: { type: 'exponential', delay: 2000 } },
  });

  async onModuleDestroy() {
    await this.queue.close();
    await this.connection.quit().catch(() => undefined);
  }

  async scheduleExpiry(leadId: string, seq: number, deadline: Date) {
    await this.queue.add(
      'expire',
      { leadId, seq },
      { jobId: jobId.expire(leadId, seq), delay: Math.max(0, deadline.getTime() - Date.now()) },
    );
  }

  async cancelExpiry(leadId: string, seq: number) {
    await this.queue.remove(jobId.expire(leadId, seq)).catch(() => undefined);
  }

  async scheduleAutoSwitch(leadId: string, seq: number, level: number, afterMinutes: number) {
    await this.queue.add(
      'auto-switch',
      { leadId, seq, level },
      { jobId: jobId.autoSwitch(leadId, seq, level), delay: afterMinutes * 60_000 },
    );
  }

  async scheduleCallback(leadId: string, seq: number, actionId: string, at: Date) {
    await this.queue.add(
      'callback-due',
      { leadId, seq, actionId },
      { jobId: jobId.callback(actionId), delay: Math.max(0, at.getTime() - Date.now()) },
    );
  }

  /** If the callback is still open this many minutes after its time, tell the managers. */
  async scheduleCallbackMissed(leadId: string, actionId: string, afterMinutes: number) {
    await this.queue.add(
      'callback-missed',
      { leadId, actionId },
      { jobId: jobId.callbackMissed(actionId), delay: afterMinutes * 60_000 },
    );
  }
}

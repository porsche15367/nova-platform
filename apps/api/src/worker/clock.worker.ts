import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { Worker, type Job } from 'bullmq';
import { createRedis } from '../redis/redis.module';
import { CLOCK_QUEUE } from '../clock/clock.queue';
import { EscalationService } from '../leads/escalation.service';

/** Runs the delayed jobs: clock expiry, auto-switch, callback reminders and missed-callback alerts. */
@Injectable()
export class ClockWorker implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly log = new Logger('ClockWorker');
  private worker?: Worker;
  private readonly connection = createRedis();

  constructor(private readonly escalation: EscalationService) {}

  async onApplicationBootstrap() {
    this.worker = new Worker(CLOCK_QUEUE, (job) => this.handle(job), { connection: this.connection, concurrency: 10 });
    this.worker.on('failed', (job, err) => this.log.error(`${job?.name} ${job?.id} failed: ${err.message}`));
    await this.escalation.recover();
    this.log.log('Clock worker started');
  }

  async onApplicationShutdown() {
    await this.worker?.close();
    await this.connection.quit().catch(() => undefined);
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

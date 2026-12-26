import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { startErrorTracking } from './errors/error-tracking';
import { env } from './config/env';
import { createDb } from './database/db';
import { waitForSchema } from './worker/wait-for-schema';
import { WorkerModule } from './worker/worker.module';

/** The timer worker: its own Railway service, same image as the API, started with `node dist/worker.js`. */
async function bootstrap() {
  startErrorTracking('worker');
  const { pool } = createDb(env().DATABASE_URL);
  await waitForSchema(pool);
  await pool.end();
  const app = await NestFactory.createApplicationContext(WorkerModule);
  app.enableShutdownHooks();
}
void bootstrap();

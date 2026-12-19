import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { env } from './config/env';
import { WorkerModule } from './worker/worker.module';

/** The timer worker: its own Railway service, same image as the API, started with `node dist/worker.js`. */
async function bootstrap() {
  env();
  const app = await NestFactory.createApplicationContext(WorkerModule);
  app.enableShutdownHooks();
}
void bootstrap();

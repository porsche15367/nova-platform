import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { startErrorTracking } from './errors/error-tracking';
import { WorkerModule } from './worker/worker.module';

/** The timer worker: its own Railway service, same image as the API, started with `node dist/worker.js`. */
async function bootstrap() {
  startErrorTracking('worker');
  const app = await NestFactory.createApplicationContext(WorkerModule);
  app.enableShutdownHooks();
}
void bootstrap();

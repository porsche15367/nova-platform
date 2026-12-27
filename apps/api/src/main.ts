import 'reflect-metadata';
import { HttpAdapterHost, NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import { json, type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import { env } from './config/env';
import { AppModule } from './app.module';
import { startErrorTracking } from './errors/error-tracking';
import { ErrorsFilter } from './errors/errors.filter';
import { RedisIoAdapter } from './socket.adapter';
import { RequestReminders } from './hr/request-reminders.service';
import { HandoverService } from './leads/handover.service';
import { rateLimiter } from './common/rate-limit';
import { REDIS } from './common/tokens';
import { ClockWorker } from './worker/clock.worker';
import { CollectionWorker } from './worker/collection.worker';
import { CommissionFiller } from './finance/commissions.service';
import { RegularReminders } from './finance/regulars.service';
import { StaffCashReminders } from './finance/staff-cash.service';
import { MonthlyAlerts } from './finance/summary.service';
import { ChequeReminders } from './finance/cheque-reminders.service';
import { CommissionReminders } from './finance/commission-forecast.service';
import { ReservationsService } from './deals/reservations.service';
import { CollectionReminders } from './collections/reminders.service';
import { AttendanceClock } from './hr/attendance-clock.service';
import { HiringReminders } from './hr/hiring-reminders.service';
import { LeavingReminders } from './hr/leaving-reminders.service';
import { PayrollReminders } from './hr/payroll-reminders.service';
import { FileReminders } from './hr/file-reminders.service';
import { EscalationService } from './leads/escalation.service';

export async function createApp() {
  const e = env();
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    logger: e.NODE_ENV === 'test' ? ['error'] : undefined,
  });
  app.set('trust proxy', 1);
  app.setGlobalPrefix('api');
  app.useGlobalFilters(new ErrorsFilter(app.get(HttpAdapterHost).httpAdapter));
  app.use(helmet());
  app.use(cookieParser());
  app.use(rateLimiter(app.get(REDIS)));
  // A sheet of units or leads is bigger than the 100 KB other requests get.
  // Wrapped, because Nest leaves out its own JSON parser for every route when it finds one registered by name.
  const large = json({ limit: '5mb' });
  app.use(['/api/inventory/import', '/api/leads/bulk'], (req: Request, res: Response, next: NextFunction) => large(req, res, next));
  app.enableCors({ origin: e.WEB_ORIGIN.split(','), credentials: true });
  const io = new RedisIoAdapter(app);
  io.connect();
  app.useWebSocketAdapter(io);
  app.enableShutdownHooks();
  return app;
}

async function bootstrap() {
  startErrorTracking('api');
  const app = await createApp();
  if (env().RUN_WORKER) {
    // Local development: run the timer worker in the same process.
    const worker = new ClockWorker(app.get(EscalationService));
    await worker.onApplicationBootstrap();
    new CollectionWorker(app.get(CollectionReminders), app.get(ChequeReminders), app.get(StaffCashReminders), app.get(RegularReminders), app.get(CommissionFiller), app.get(CommissionReminders), app.get(MonthlyAlerts), app.get(ReservationsService), app.get(FileReminders), app.get(AttendanceClock), app.get(PayrollReminders), app.get(LeavingReminders), app.get(HiringReminders), app.get(RequestReminders), app.get(HandoverService)).onApplicationBootstrap();
  }
  await app.listen(env().PORT);
  console.log(`API on :${env().PORT}`);
}

if (require.main === module) void bootstrap();

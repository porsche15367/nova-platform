import { Module } from '@nestjs/common';
import { StorageService } from '../attachments/storage.service';
import { EmployeesController, OwnFileController } from './employees.controller';
import { EmployeesService } from './employees.service';
import { FileReminders } from './file-reminders.service';

/** The people who work in the company. Depends only on the core. */
@Module({ controllers: [EmployeesController, OwnFileController], providers: [EmployeesService, StorageService, FileReminders] })
export class HrModule {}

/** The reminders alone, for the worker process. */
@Module({ providers: [FileReminders], exports: [FileReminders] })
export class HrCoreModule {}

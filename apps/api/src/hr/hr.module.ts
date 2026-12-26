import { Module } from '@nestjs/common';
import { StorageService } from '../attachments/storage.service';
import { AttendanceClock } from './attendance-clock.service';
import { AttendanceController, OwnAttendanceController } from './attendance.controller';
import { AttendanceService } from './attendance.service';
import { EmployeesController, OwnFileController } from './employees.controller';
import { EmployeesService } from './employees.service';
import { FileReminders } from './file-reminders.service';
import { LeaveController, OwnLeaveController } from './leave.controller';
import { LeaveService } from './leave.service';

/** The people who work in the company. Depends only on the core, and reads client meetings for attendance. */
@Module({ controllers: [EmployeesController, OwnFileController, AttendanceController, OwnAttendanceController, LeaveController, OwnLeaveController], providers: [EmployeesService, StorageService, FileReminders, AttendanceService, AttendanceClock, LeaveService] })
export class HrModule {}

/** The reminders alone, for the worker process. */
@Module({ providers: [FileReminders, AttendanceService, AttendanceClock], exports: [FileReminders, AttendanceClock] })
export class HrCoreModule {}

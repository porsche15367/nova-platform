import { Module } from '@nestjs/common';
import { StorageService } from '../attachments/storage.service';
import { FinanceCoreModule, FinanceModule } from '../finance/finance.module';
import { AdvancesService } from './advances.service';
import { AttendanceClock } from './attendance-clock.service';
import { AttendanceController, OwnAttendanceController } from './attendance.controller';
import { AttendanceService } from './attendance.service';
import { CommissionApprovalsService } from './commission-approvals.service';
import { EmployeesController, OwnFileController } from './employees.controller';
import { EmployeesService } from './employees.service';
import { FileReminders } from './file-reminders.service';
import { HiringController, OwnHiringController } from './hiring.controller';
import { HiringReminders } from './hiring-reminders.service';
import { HiringService } from './hiring.service';
import { LeaveController, OwnLeaveController } from './leave.controller';
import { LeaveService } from './leave.service';
import { LeavingController, OwnMovesController } from './leaving.controller';
import { LeavingReminders } from './leaving-reminders.service';
import { LeavingService } from './leaving.service';
import { PayrollCalc } from './payroll-calc.service';
import { PayrollOwnService } from './payroll-own.service';
import { PayrollReminders } from './payroll-reminders.service';
import { RequestReminders } from './request-reminders.service';
import { OwnPayController, PayrollController } from './payroll.controller';
import { PayrollService } from './payroll.service';

/** The people who work in the company. Reads client meetings for attendance, and pays salaries through the company's books. */
@Module({
  imports: [FinanceModule],
  controllers: [EmployeesController, OwnFileController, AttendanceController, OwnAttendanceController, LeaveController, OwnLeaveController, PayrollController, OwnPayController, LeavingController, OwnMovesController, HiringController, OwnHiringController],
  providers: [EmployeesService, StorageService, FileReminders, AttendanceService, AttendanceClock, LeaveService, PayrollCalc, PayrollService, PayrollOwnService, PayrollReminders, CommissionApprovalsService, AdvancesService, LeavingService, LeavingReminders, RequestReminders, HiringService, HiringReminders],
})
export class HrModule {}

/** The reminders alone, for the worker process. */
@Module({ imports: [FinanceCoreModule], providers: [FileReminders, AttendanceService, AttendanceClock, PayrollReminders, LeavingReminders, RequestReminders, HiringReminders], exports: [FileReminders, AttendanceClock, PayrollReminders, LeavingReminders, RequestReminders, HiringReminders] })
export class HrCoreModule {}

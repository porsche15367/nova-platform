import { Module } from '@nestjs/common';
import { AccountsService } from './accounts.service';
import { BooksService } from './books.service';
import { EntriesService } from './entries.service';
import { ApproverService } from './approver.service';
import { ChequeReminders } from './cheque-reminders.service';
import { ChequesService } from './cheques.service';
import { BankService } from './bank.service';
import { MonthlyAlerts, SummaryService } from './summary.service';
import { FinanceController } from './finance.controller';
import { InvoicesService } from './invoices.service';
import { PaymentsService } from './payments.service';
import { CommissionForecast, CommissionReminders } from './commission-forecast.service';
import { CommissionsController } from './commissions.controller';
import { CommissionFiller, CommissionsService } from './commissions.service';
import { RegularsController } from './regulars.controller';
import { RegularReminders, RegularsService } from './regulars.service';
import { StaffCashController } from './staff-cash.controller';
import { StaffCashReminders, StaffCashService } from './staff-cash.service';
import { TeamSharesController } from './team-shares.controller';
import { TeamSharesService } from './team-shares.service';
import { TaxesController } from './taxes.controller';
import { TaxesService } from './taxes.service';
import { TaxReportService } from './tax-report.service';
import { TeamPayoutsService } from './team-payouts.service';
import { SuppliersController } from './suppliers.controller';
import { SuppliersService } from './suppliers.service';

/** The company's books. Depends only on the core, so a company can run it with or without the brokerage module. */
@Module({
  controllers: [FinanceController, SuppliersController, StaffCashController, RegularsController, CommissionsController, TeamSharesController, TaxesController],
  exports: [BooksService, EntriesService, ApproverService, PaymentsService, RegularsService],
  providers: [BooksService, AccountsService, EntriesService, ApproverService, PaymentsService, SuppliersService, InvoicesService, ChequesService, ChequeReminders, StaffCashService, StaffCashReminders, RegularsService, RegularReminders, CommissionsService, TeamSharesService, TeamPayoutsService, TaxesService, TaxReportService, CommissionFiller, CommissionForecast, CommissionReminders, BankService, SummaryService, MonthlyAlerts],
})
export class FinanceModule {}

/** The reminders alone, for the worker process. */
@Module({ providers: [BooksService, ApproverService, ChequeReminders, StaffCashReminders, RegularReminders, CommissionFiller, CommissionReminders, MonthlyAlerts], exports: [ApproverService, ChequeReminders, StaffCashReminders, RegularReminders, CommissionFiller, CommissionReminders, MonthlyAlerts] })
export class FinanceCoreModule {}

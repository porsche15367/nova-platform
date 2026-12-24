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
import { PaymentsService } from './payments.service';

/** The company's books. Depends only on the core, so a company can run it with or without the brokerage module. */
@Module({
  controllers: [FinanceController],
  providers: [BooksService, AccountsService, EntriesService, ApproverService, PaymentsService, ChequesService, ChequeReminders, BankService, SummaryService, MonthlyAlerts],
})
export class FinanceModule {}

/** The reminders alone, for the worker process. */
@Module({ providers: [ChequeReminders, MonthlyAlerts], exports: [ChequeReminders, MonthlyAlerts] })
export class FinanceCoreModule {}

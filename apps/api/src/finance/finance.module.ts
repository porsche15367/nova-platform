import { Module } from '@nestjs/common';
import { AccountsService } from './accounts.service';
import { BooksService } from './books.service';
import { EntriesService } from './entries.service';
import { FinanceController } from './finance.controller';

/** The company's books. Depends only on the core, so a company can run it with or without the brokerage module. */
@Module({
  controllers: [FinanceController],
  providers: [BooksService, AccountsService, EntriesService],
})
export class FinanceModule {}

import { Body, Controller, Delete, ForbiddenException, Get, Param, ParseUUIDPipe, Patch, Post, Put, Query, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { ENTRY_STATUSES, MAX_PIASTERS } from '@nova/shared';
import { hasRole } from '../auth/actor';
import { CurrentActor, Roles, type CompanyActor } from '../auth/decorators';
import { pageQuery } from '../common/page';
import { ZodPipe } from '../common/zod.pipe';
import { AccountsService } from './accounts.service';
import { BooksService } from './books.service';
import { EntriesService } from './entries.service';
import { FinanceGuard } from './finance.guard';

const month = z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/);
const day = z.iso.date().refine((d) => d >= '2000-01-01' && d <= '2099-12-31');
const name = z.string().trim().min(2).max(120);
const code = z.string().regex(/^\d{2,12}$/);
const amount = z.number().int().min(-MAX_PIASTERS).max(MAX_PIASTERS).refine((n) => n !== 0);
const reason = z.string().trim().min(3).max(300);

const accountSchema = z.object({ parentId: z.uuid(), code: code.optional(), nameEn: name, nameAr: name, isLeaf: z.boolean() });
const accountPatch = z.object({ nameEn: name.optional(), nameAr: name.optional(), code: code.optional(), active: z.boolean().optional() });
const entrySchema = z.object({
  date: day,
  memo: z.string().trim().min(2).max(300),
  opening: z.boolean().optional(),
  lines: z.array(z.object({ accountId: z.uuid(), amount, memo: z.string().trim().max(300).nullish() })).min(1).max(200),
});
const range = z.object({ from: month, to: month }).refine((r) => r.from <= r.to, { message: 'The first month is after the last' });
const statementSchema = z.object({ from: month, to: month, page: z.coerce.number().int().min(1).max(10_000).optional() }).refine((r) => r.from <= r.to, { message: 'The first month is after the last' });
const entriesQuery = z.object({ status: z.enum(ENTRY_STATUSES).optional(), q: z.string().max(80).optional(), accountId: z.uuid().optional(), ...pageQuery });

/** The CEO and the GM read everything here. Only the accountant writes, so the person who approves money isn't the one who books it. */
function writer(a: CompanyActor): CompanyActor {
  if (!hasRole(a, 'FINANCE')) throw new ForbiddenException('Only the accountant can change the books');
  return a;
}

@Controller('finance')
@UseGuards(FinanceGuard)
@Roles('FINANCE', 'GM')
export class FinanceController {
  constructor(
    private readonly books: BooksService,
    private readonly accounts: AccountsService,
    private readonly entries: EntriesService,
  ) {}

  @Get('books')
  getBooks(@CurrentActor() a: CompanyActor) {
    return this.books.get(a);
  }

  @Put('books')
  start(@CurrentActor() a: CompanyActor, @Body(new ZodPipe(z.object({ startMonth: month }))) b: { startMonth: string }) {
    return this.books.start(writer(a), b.startMonth);
  }

  @Get('accounts')
  tree(@CurrentActor() a: CompanyActor) {
    return this.accounts.list(a);
  }

  @Post('accounts')
  addAccount(@CurrentActor() a: CompanyActor, @Body(new ZodPipe(accountSchema)) b: z.infer<typeof accountSchema>) {
    return this.accounts.create(writer(a), b);
  }

  @Patch('accounts/:id')
  changeAccount(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(accountPatch)) b: z.infer<typeof accountPatch>) {
    return this.accounts.update(writer(a), id, b);
  }

  @Delete('accounts/:id')
  removeAccount(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string) {
    return this.accounts.remove(writer(a), id);
  }

  @Get('accounts/:id/statement')
  statement(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string, @Query(new ZodPipe(statementSchema)) q: z.infer<typeof statementSchema>) {
    return this.accounts.statement(a, id, q);
  }

  @Get('trial-balance')
  trialBalance(@CurrentActor() a: CompanyActor, @Query(new ZodPipe(range)) q: z.infer<typeof range>) {
    return this.accounts.trialBalance(a, q);
  }

  @Get('entries')
  listEntries(@CurrentActor() a: CompanyActor, @Query(new ZodPipe(entriesQuery)) q: z.infer<typeof entriesQuery>) {
    return this.entries.list(a, q);
  }

  @Get('entries/:id')
  entry(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string) {
    return this.entries.get(a, id);
  }

  @Post('entries')
  createEntry(@CurrentActor() a: CompanyActor, @Body(new ZodPipe(entrySchema)) b: z.infer<typeof entrySchema>) {
    return this.entries.create(writer(a), b);
  }

  @Put('entries/:id')
  updateEntry(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(entrySchema)) b: z.infer<typeof entrySchema>) {
    return this.entries.update(writer(a), id, b);
  }

  @Delete('entries/:id')
  removeEntry(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string) {
    return this.entries.remove(writer(a), id);
  }

  @Post('entries/:id/post')
  postEntry(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string) {
    return this.entries.post(writer(a), id);
  }

  @Post('entries/:id/reverse')
  reverseEntry(
    @CurrentActor() a: CompanyActor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(z.object({ date: day, reason }))) b: { date: string; reason: string },
  ) {
    return this.entries.reverse(writer(a), id, b);
  }

  @Get('months')
  months(@CurrentActor() a: CompanyActor) {
    return this.books.months(a);
  }

  @Post('months/:month/lock')
  lockMonth(@CurrentActor() a: CompanyActor, @Param('month', new ZodPipe(month)) m: string) {
    return this.books.lockMonth(writer(a), m);
  }

  @Post('months/:month/reopen')
  reopenMonth(@CurrentActor() a: CompanyActor, @Param('month', new ZodPipe(month)) m: string, @Body(new ZodPipe(z.object({ reason }))) b: { reason: string }) {
    return this.books.reopenMonth(writer(a), m, b.reason);
  }

  @Get('history')
  history(@CurrentActor() a: CompanyActor, @Query(new ZodPipe(z.object(pageQuery))) q: { limit?: number; cursor?: string }) {
    return this.books.events(a, q);
  }
}

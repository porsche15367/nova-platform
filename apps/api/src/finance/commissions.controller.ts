import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Put, Query, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { COMMISSION_VIEWS, MAX_PIASTERS, TERM_PARTS_MAX } from '@nova/shared';
import { CurrentActor, Roles, type CompanyActor } from '../auth/decorators';
import { pageQuery } from '../common/page';
import { ZodPipe } from '../common/zod.pipe';
import { CommissionForecast } from './commission-forecast.service';
import { CommissionsService } from './commissions.service';
import { day, positive, writer } from './finance.controller';
import { FinanceGuard } from './finance.guard';

const percent = z.number().int().min(0).max(10_000);
const days = z.number().int().min(0).max(730);
const listSchema = z.object({ view: z.enum(COMMISSION_VIEWS), developer: z.string().max(160).optional(), q: z.string().max(80).optional(), ...pageQuery });
const setSchema = z.object({ parts: z.array(z.object({ clientPercent: percent, amount: positive, days })).max(TERM_PARTS_MAX) });
const earnSchema = z.union([z.strictObject({ date: day }), z.strictObject({ opening: z.literal(true), date: day, left: z.number().int().min(0).max(MAX_PIASTERS) })]);
const receiptSchema = z.object({
  payer: z.string().trim().min(2).max(160),
  date: day,
  accountId: z.uuid().nullable(),
  cheque: z.object({ number: z.string().trim().min(1).max(40), bank: z.string().trim().min(1).max(80), dueDate: day }).nullish(),
  withheld: z.number().int().min(0).max(MAX_PIASTERS),
  parts: z.array(z.object({ id: z.uuid(), amount: positive })).min(1).max(100).refine((l) => new Set(l.map((p) => p.id)).size === l.length),
});
const shareSchema = z.object({ date: day });
const filterSchema = z.object({ developer: z.string().max(160).optional(), project: z.string().max(160).optional(), teamId: z.uuid().optional() });
const remindSchema = z.object({ at: z.iso.datetime(), reason: z.string().trim().min(3).max(300) });
const termsSchema = z.object({
  developerId: z.uuid(),
  projectId: z.uuid().nullable(),
  rate: percent.min(1),
  parts: z.array(z.object({ clientPercent: percent, share: percent.min(1), days })).min(1).max(TERM_PARTS_MAX),
});

/** Nova's commission from developers. The CEO and the GM read it, and only the accountant records. */
@Controller('finance/commissions')
@UseGuards(FinanceGuard)
@Roles('FINANCE', 'GM')
export class CommissionsController {
  constructor(
    private readonly commissions: CommissionsService,
    private readonly forecast: CommissionForecast,
  ) {}

  @Get()
  list(@CurrentActor() a: CompanyActor, @Query(new ZodPipe(listSchema)) q: z.infer<typeof listSchema>) {
    return this.commissions.list(a, q);
  }

  @Get('summary')
  summary(@CurrentActor() a: CompanyActor) {
    return this.commissions.summary(a);
  }

  @Get('developers')
  developers(@CurrentActor() a: CompanyActor) {
    return this.commissions.developers(a);
  }

  @Get('expected')
  expected(@CurrentActor() a: CompanyActor, @Query(new ZodPipe(filterSchema)) q: z.infer<typeof filterSchema>) {
    return this.forecast.months(a, q);
  }

  @Get('expected/:bucket')
  expectedParts(@CurrentActor() a: CompanyActor, @Param('bucket') bucket: string, @Query(new ZodPipe(filterSchema)) q: z.infer<typeof filterSchema>) {
    return this.forecast.parts(a, bucket, q);
  }

  @Get('terms')
  terms(@CurrentActor() a: CompanyActor) {
    return this.commissions.terms(a);
  }

  @Put('terms')
  setTerms(@CurrentActor() a: CompanyActor, @Body(new ZodPipe(termsSchema)) b: z.infer<typeof termsSchema>) {
    return this.commissions.setTerms(writer(a), b);
  }

  @Delete('terms/:id')
  removeTerms(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string) {
    return this.commissions.removeTerms(writer(a), id);
  }

  @Get('deals/:id')
  deal(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string) {
    return this.commissions.deal(a, id);
  }

  @Put('deals/:id')
  set(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(setSchema)) b: z.infer<typeof setSchema>) {
    return this.commissions.set(writer(a), id, b);
  }

  @Post('parts/:id/earn')
  earn(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(earnSchema)) b: z.infer<typeof earnSchema>) {
    return this.commissions.earn(writer(a), id, b);
  }

  @Post('parts/:id/share')
  share(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(shareSchema)) b: z.infer<typeof shareSchema>) {
    return this.commissions.share(writer(a), id, b.date);
  }

  @Post('parts/:id/vat')
  vat(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(shareSchema)) b: z.infer<typeof shareSchema>) {
    return this.commissions.vat(writer(a), id, b.date);
  }

  @Post('parts/:id/unearn')
  unearn(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string) {
    return this.commissions.unearn(writer(a), id);
  }

  @Post('parts/:id/remind')
  remind(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(remindSchema)) b: z.infer<typeof remindSchema>) {
    return this.forecast.remind(writer(a), id, b);
  }

  @Post('receipts')
  receive(@CurrentActor() a: CompanyActor, @Body(new ZodPipe(receiptSchema)) b: z.infer<typeof receiptSchema>) {
    return this.commissions.receive(writer(a), b);
  }
}

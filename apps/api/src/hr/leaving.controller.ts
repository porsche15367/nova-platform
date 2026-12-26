import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { LEAVING_KINDS, LETTER_KINDS } from '@nova/shared';
import { CurrentActor, Roles, type CompanyActor } from '../auth/decorators';
import { ZodPipe } from '../common/zod.pipe';
import { day } from '../finance/finance.controller';
import { HrGuard } from './hr.guard';
import { LeavingService } from './leaving.service';

const reason = z.string().trim().min(2).max(300);
const text = z.string().trim().max(300).transform((s) => s || null).nullish().transform((s) => s ?? null);
const resignSchema = z.object({ lastDay: day, reason });
const startSchema = resignSchema.extend({ kind: z.enum(LEAVING_KINDS) });
const decideSchema = z.object({ approve: z.boolean(), lastDay: day.optional(), note: text }).refine((b) => b.approve || b.note, 'Write why');
const propertySchema = z.object({ name: z.string().trim().min(2).max(120), details: text, givenOn: day });
const backSchema = z.object({ day, note: text });
const letterSchema = z.object({ kind: z.enum(LETTER_KINDS), language: z.enum(['ar', 'en']), addressedTo: text });
const answerSchema = z.object({ ready: z.boolean(), note: text }).refine((b) => b.ready || b.note, 'Write why');

/** People joining and leaving, for HR and the CEO. */
@Controller('hr/moves')
@UseGuards(HrGuard)
@Roles('HR')
export class LeavingController {
  constructor(private readonly service: LeavingService) {}

  @Get()
  moves(@CurrentActor() a: CompanyActor) {
    return this.service.moves(a);
  }

  @Get('people/:id')
  one(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.ofEmployee(a, id);
  }

  @Post('people/:id/leaving')
  start(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(startSchema)) b: z.infer<typeof startSchema>) {
    return this.service.start(a, id, b);
  }

  @Post('people/:id/leaving/decide')
  decide(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(decideSchema)) b: z.infer<typeof decideSchema>) {
    return this.service.decide(a, id, b);
  }

  @Delete('people/:id/leaving')
  cancel(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.cancel(a, id);
  }

  @Post('people/:id/property')
  give(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(propertySchema)) b: z.infer<typeof propertySchema>) {
    return this.service.give(a, id, b);
  }

  @Post('property/:id/back')
  back(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(backSchema)) b: z.infer<typeof backSchema>) {
    return this.service.back(a, id, b);
  }

  @Post('people/:id/letters')
  write(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(letterSchema)) b: z.infer<typeof letterSchema>) {
    return this.service.writeLetter(a, id, b);
  }

  @Get('letters/:id')
  letter(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.letter(a, id);
  }

  @Post('letters/:id/answer')
  answer(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(answerSchema)) b: z.infer<typeof answerSchema>) {
    return this.service.answerLetter(a, id, b);
  }
}

/** What an employee does themselves: resign, confirm what they received, and ask for letters. */
@Controller('hr/me/moves')
@UseGuards(HrGuard)
export class OwnMovesController {
  constructor(private readonly service: LeavingService) {}

  @Get()
  own(@CurrentActor() a: CompanyActor) {
    return this.service.own(a);
  }

  @Post('resign')
  resign(@CurrentActor() a: CompanyActor, @Body(new ZodPipe(resignSchema)) b: z.infer<typeof resignSchema>) {
    return this.service.resign(a, b);
  }

  @Delete('resign')
  withdraw(@CurrentActor() a: CompanyActor) {
    return this.service.withdraw(a);
  }

  @Post('property/:id/confirm')
  confirm(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.confirm(a, id);
  }

  @Post('letters')
  ask(@CurrentActor() a: CompanyActor, @Body(new ZodPipe(letterSchema)) b: z.infer<typeof letterSchema>) {
    return this.service.askLetter(a, b);
  }

  @Delete('letters/:id')
  cancelLetter(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.cancelLetter(a, id);
  }
}

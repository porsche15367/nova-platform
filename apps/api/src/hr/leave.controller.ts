import { BadRequestException, Body, Controller, Get, Param, ParseUUIDPipe, Post, Put, Query, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { z } from 'zod';
import { LEAVE_KINDS, PAY_CHOICES } from '@nova/shared';
import { FILE_TYPES, MAX_FILE_BYTES } from '../attachments/file-types';
import { CurrentActor, Roles, type CompanyActor } from '../auth/decorators';
import { ZodPipe } from '../common/zod.pipe';
import { day } from '../finance/finance.controller';
import { time } from './attendance.controller';
import { BOARD_ROLES } from './attendance.service';
import { HrGuard } from './hr.guard';
import { LeaveService } from './leave.service';

const text = z.string().trim().max(300).transform((s) => s || null);
const pay = z.number().refine((n) => (PAY_CHOICES as readonly number[]).includes(n), 'Pick one of the choices');
const dates = { kind: z.enum(LEAVE_KINDS), from: day, to: day };
const askSchema = z.object({ ...dates, startsAt: time.nullish(), endsAt: time.nullish(), reason: text.nullish() });
const enterSchema = askSchema.extend({ pay: pay.optional() });
const decideSchema = z.object({ approve: z.boolean(), note: text.nullish(), pay: pay.optional() });
const cutSchema = z.object({ lastDay: day.nullable(), note: z.string().trim().min(2).max(300) });
const adjustSchema = z.object({ days: z.number().int().min(-365).max(365).refine((n) => n !== 0, 'Enter the days'), reason: z.string().trim().min(2).max(300) });
const daysSchema = z.object({ days: z.number().int().min(15).max(90).nullable() });

/** Requests for time off, for whoever answers them: managers first, then HR. */
@Controller('hr/leave')
@UseGuards(HrGuard)
@Roles(...BOARD_ROLES)
export class LeaveController {
  constructor(private readonly leave: LeaveService) {}

  @Get('waiting')
  waiting(@CurrentActor() a: CompanyActor) {
    return this.leave.waiting(a);
  }

  @Get()
  upcoming(@CurrentActor() a: CompanyActor) {
    return this.leave.upcoming(a);
  }

  @Post(':id/decide')
  decide(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(decideSchema)) b: z.infer<typeof decideSchema>) {
    return this.leave.decide(a, id, { ...b, note: b.note ?? null });
  }

  @Roles('HR')
  @Post(':id/cut')
  cut(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(cutSchema)) b: z.infer<typeof cutSchema>) {
    return this.leave.cut(a, id, b.lastDay, b.note);
  }

  @Roles('HR')
  @Get(':id/paper/url')
  paper(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string) {
    return this.leave.paperUrl(a, id);
  }

  @Roles('HR')
  @Get('employees/:id')
  ofEmployee(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string) {
    return this.leave.ofEmployee(a, id);
  }

  @Roles('HR')
  @Post('employees/:id')
  enter(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(enterSchema)) b: z.infer<typeof enterSchema>) {
    return this.leave.enter(a, id, b);
  }

  @Roles('HR')
  @Post('employees/:id/adjust')
  adjust(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(adjustSchema)) b: z.infer<typeof adjustSchema>) {
    return this.leave.adjust(a, id, b.days, b.reason);
  }

  @Roles('HR')
  @Put('employees/:id/days')
  days(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(daysSchema)) b: z.infer<typeof daysSchema>) {
    return this.leave.setOwnDays(a, id, b.days);
  }
}

/** An employee's own time off, whatever their role. */
@Controller('hr/me/leave')
@UseGuards(HrGuard)
export class OwnLeaveController {
  constructor(private readonly leave: LeaveService) {}

  @Get()
  own(@CurrentActor() a: CompanyActor) {
    return this.leave.own(a);
  }

  @Get('preview')
  preview(@CurrentActor() a: CompanyActor, @Query(new ZodPipe(z.object(dates))) q: { kind: (typeof LEAVE_KINDS)[number]; from: string; to: string }) {
    return this.leave.ownPreview(a, q);
  }

  @Post()
  ask(@CurrentActor() a: CompanyActor, @Body(new ZodPipe(askSchema)) b: z.infer<typeof askSchema>) {
    return this.leave.ask(a, b);
  }

  @Post(':id/cancel')
  takeBack(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string) {
    return this.leave.takeBack(a, id);
  }

  @Post(':id/paper')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_FILE_BYTES } }))
  paper(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string, @UploadedFile() file?: Express.Multer.File) {
    if (!file) throw new BadRequestException('No file');
    if (!FILE_TYPES.includes(file.mimetype)) throw new BadRequestException('Use a PDF or a photo (JPG, PNG, WEBP, HEIC)');
    return this.leave.addPaper(a, id, file);
  }

  @Get(':id/paper/url')
  paperUrl(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string) {
    return this.leave.paperUrl(a, id);
  }
}

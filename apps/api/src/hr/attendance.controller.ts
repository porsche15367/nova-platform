import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Put, Query, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { ATTENDANCE_STATUSES, RADIUS_MAX_M, RADIUS_MIN_M } from '@nova/shared';
import { CurrentActor, Roles, type CompanyActor } from '../auth/decorators';
import { businessDay } from '../common/time';
import { ZodPipe } from '../common/zod.pipe';
import { day } from '../finance/finance.controller';
import { AttendanceService, BOARD_ROLES } from './attendance.service';
import { HrGuard } from './hr.guard';
import { LeaveService } from './leave.service';

export const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM');
const month = z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/, 'Use YYYY-MM');
const reason = z.string().trim().min(2).max(300);
const lat = z.number().min(-90).max(90);
const lng = z.number().min(-180).max(180);

const checkSchema = z.object({ lat, lng, accuracy: z.number().min(0).max(1_000_000), device: z.string().max(64).optional() });
const fixSchema = z.object({ day, checkIn: time, checkOut: time.nullable(), reason });
const dayFixSchema = z.object({ status: z.enum(ATTENDANCE_STATUSES), checkIn: time.nullable(), checkOut: time.nullable(), reason });
const decideSchema = z.object({ approve: z.boolean(), note: z.string().trim().max(300).transform((s) => s || null).nullish() });
const rulesSchema = z.object({ workDays: z.array(z.number().int().min(0).max(6)).min(1).max(7), startsAt: time, endsAt: time, grace: z.number().int().min(0).max(120), since: day });
const placeSchema = z.object({ name: z.string().trim().min(2).max(80), lat, lng, radius: z.number().int().min(RADIUS_MIN_M).max(RADIUS_MAX_M) });
const holidaySchema = z.object({ day, name: z.string().trim().min(2).max(80) });
const hoursSchema = z.object({ startsAt: time.nullable(), endsAt: time.nullable(), checksIn: z.boolean() });
const monthQuery = z.object({ month: month.optional() });

/** Everyone's attendance: HR and the CEO look after it, and managers see their own people's day. */
@Controller('hr/attendance')
@UseGuards(HrGuard)
@Roles('HR')
export class AttendanceController {
  constructor(
    private readonly attendance: AttendanceService,
    private readonly leave: LeaveService,
  ) {}

  @Roles(...BOARD_ROLES)
  @Get()
  board(@CurrentActor() a: CompanyActor, @Query(new ZodPipe(z.object({ day: day.optional() }))) q: { day?: string }) {
    return this.attendance.board(a, q.day);
  }

  @Get('fixes')
  fixes(@CurrentActor() a: CompanyActor) {
    return this.attendance.fixes(a.companyId, { waiting: true });
  }

  @Post('fixes/:id/decide')
  decide(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(decideSchema)) b: z.infer<typeof decideSchema>) {
    return this.attendance.decideFix(a, id, b.approve, b.note ?? null);
  }

  @Get('setup')
  setup(@CurrentActor() a: CompanyActor) {
    return this.attendance.setup(a.companyId);
  }

  @Put('setup')
  async setRules(@CurrentActor() a: CompanyActor, @Body(new ZodPipe(rulesSchema)) b: z.infer<typeof rulesSchema>) {
    const set = await this.attendance.setRules(a, b);
    await this.leave.recount(a.companyId, businessDay());
    return set;
  }

  @Post('places')
  addPlace(@CurrentActor() a: CompanyActor, @Body(new ZodPipe(placeSchema)) b: z.infer<typeof placeSchema>) {
    return this.attendance.addPlace(a, b);
  }

  @Delete('places/:id')
  removePlace(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string) {
    return this.attendance.removePlace(a, id);
  }

  @Post('holidays')
  async addHoliday(@CurrentActor() a: CompanyActor, @Body(new ZodPipe(holidaySchema)) b: z.infer<typeof holidaySchema>) {
    const set = await this.attendance.addHoliday(a, b.day, b.name);
    await this.leave.recount(a.companyId, b.day);
    return set;
  }

  @Delete('holidays/:day')
  async removeHoliday(@CurrentActor() a: CompanyActor, @Param('day', new ZodPipe(day)) d: string) {
    const set = await this.attendance.removeHoliday(a, d);
    await this.leave.recount(a.companyId, d);
    return set;
  }

  @Get('employees/:id')
  month(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string, @Query(new ZodPipe(monthQuery)) q: z.infer<typeof monthQuery>) {
    return this.attendance.month(a.companyId, id, q.month);
  }

  @Put('employees/:id/hours')
  hours(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(hoursSchema)) b: z.infer<typeof hoursSchema>) {
    return this.attendance.setHours(a, id, b);
  }

  @Put('employees/:id/days/:day')
  fixDay(
    @CurrentActor() a: CompanyActor,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('day', new ZodPipe(day)) d: string,
    @Body(new ZodPipe(dayFixSchema)) b: z.infer<typeof dayFixSchema>,
  ) {
    return this.attendance.fixDay(a, id, d, b);
  }
}

/** An employee's own attendance, whatever their role. */
@Controller('hr/me/attendance')
@UseGuards(HrGuard)
export class OwnAttendanceController {
  constructor(private readonly attendance: AttendanceService) {}

  @Get('today')
  today(@CurrentActor() a: CompanyActor) {
    return this.attendance.today(a);
  }

  @Get()
  async month(@CurrentActor() a: CompanyActor, @Query(new ZodPipe(monthQuery)) q: z.infer<typeof monthQuery>) {
    return this.attendance.month(a.companyId, await this.attendance.ownId(a), q.month);
  }

  @Post('in')
  checkIn(@CurrentActor() a: CompanyActor, @Body(new ZodPipe(checkSchema)) b: z.infer<typeof checkSchema>) {
    return this.attendance.checkIn(a, b);
  }

  @Post('out')
  checkOut(@CurrentActor() a: CompanyActor, @Body(new ZodPipe(checkSchema)) b: z.infer<typeof checkSchema>) {
    return this.attendance.checkOut(a, b);
  }

  @Post('fixes')
  ask(@CurrentActor() a: CompanyActor, @Body(new ZodPipe(fixSchema)) b: z.infer<typeof fixSchema>) {
    return this.attendance.askFix(a, b);
  }

  @Post('fixes/:id/cancel')
  cancel(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string) {
    return this.attendance.cancelFix(a, id);
  }
}

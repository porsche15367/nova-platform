import { BadRequestException, Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { z } from 'zod';
import { CONTRACT_KINDS, EMPLOYEE_PAPERS, EMPLOYEE_VIEWS, LEAVING_KINDS, MAX_PIASTERS } from '@nova/shared';
import { FILE_TYPES, MAX_FILE_BYTES } from '../attachments/file-types';
import { CurrentActor, Roles, type CompanyActor } from '../auth/decorators';
import { pageQuery } from '../common/page';
import { ZodPipe } from '../common/zod.pipe';
import { day, positive } from '../finance/finance.controller';
import { EmployeesService } from './employees.service';
import { HrGuard } from './hr.guard';

/** An empty box clears the field. */
const text = (max: number) => z.string().trim().max(max).transform((s) => s || null).nullish();
const phone = z
  .string()
  .trim()
  .max(40)
  .refine((s) => !s || (/^\+?[\d\s\-()]+$/.test(s) && s.replace(/\D/g, '').length >= 8), 'Not a phone number')
  .transform((s) => s || null)
  .nullish();
const compact = (max: number) => z.string().max(max * 2).transform((s) => s.replace(/[\s-]/g, '').toUpperCase() || null).pipe(z.string().max(max).nullable()).nullish();

const own = { address: text(300), emergencyName: text(120), emergencyPhone: phone };
const employeeSchema = z.object({
  ...own,
  name: z.string().trim().min(2).max(120),
  nameAr: text(120),
  phone,
  idNumber: compact(20),
  jobTitle: text(120),
  startDate: day.nullish(),
  trialEnd: day.nullish(),
  contractKind: z.enum(CONTRACT_KINDS).nullish(),
  contractEnd: day.nullish(),
  insuranceNumber: compact(20),
  insuredPay: z.number().int().min(1).max(MAX_PIASTERS).nullish(),
  bankName: text(120),
  bankAccount: compact(34),
});
const ownSchema = z.object(own);
const salarySchema = z.object({ salary: positive, allowances: z.union([z.literal(0), positive]), startsOn: day, reason: text(300) });
const decideSchema = z.object({ approve: z.boolean(), note: text(300) });
const leaveSchema = z.object({ day, reason: z.string().trim().min(2).max(300), kind: z.enum(LEAVING_KINDS).optional() });
const paperSchema = z.object({ kind: z.enum(EMPLOYEE_PAPERS), expiresOn: z.union([z.literal('').transform(() => null), day]).nullish() });
const listSchema = z.object({ q: z.string().max(80).optional(), view: z.enum(EMPLOYEE_VIEWS).optional(), ...pageQuery });

/** Employee files, for HR and the CEO. */
@Controller('hr/employees')
@UseGuards(HrGuard)
@Roles('HR')
export class EmployeesController {
  constructor(private readonly employees: EmployeesService) {}

  @Get()
  list(@CurrentActor() a: CompanyActor, @Query(new ZodPipe(listSchema)) q: z.infer<typeof listSchema>) {
    return this.employees.list(a, q);
  }

  @Get('counts')
  counts(@CurrentActor() a: CompanyActor) {
    return this.employees.counts(a);
  }

  /** Names to place in the org chart, for whoever manages logins. */
  @Roles('GM', 'ADMIN')
  @Get('choices')
  choices(@CurrentActor() a: CompanyActor, @Query(new ZodPipe(z.object({ q: z.string().max(80).optional() }))) q: { q?: string }) {
    return this.employees.choices(a.companyId, q.q);
  }

  @Post()
  create(@CurrentActor() a: CompanyActor, @Body(new ZodPipe(employeeSchema)) b: z.infer<typeof employeeSchema>) {
    return this.employees.create(a, b);
  }

  @Get(':id')
  get(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string) {
    return this.employees.get(a, id);
  }

  @Patch(':id')
  update(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(employeeSchema.partial())) b: Partial<z.infer<typeof employeeSchema>>) {
    return this.employees.update(a, id, b);
  }

  @Post(':id/leave')
  leave(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(leaveSchema)) b: z.infer<typeof leaveSchema>) {
    return this.employees.leave(a, id, b);
  }

  @Post(':id/come-back')
  comeBack(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string) {
    return this.employees.comeBack(a, id);
  }

  @Post(':id/salaries')
  askSalary(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(salarySchema)) b: z.infer<typeof salarySchema>) {
    return this.employees.askSalary(a, id, b);
  }

  @Roles('CEO')
  @Post(':id/salaries/:salaryId/decide')
  decide(
    @CurrentActor() a: CompanyActor,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('salaryId', ParseUUIDPipe) salaryId: string,
    @Body(new ZodPipe(decideSchema)) b: z.infer<typeof decideSchema>,
  ) {
    return this.employees.decideSalary(a, id, salaryId, b.approve, b.note ?? null);
  }

  @Post(':id/salaries/:salaryId/cancel')
  cancel(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string, @Param('salaryId', ParseUUIDPipe) salaryId: string) {
    return this.employees.cancelSalary(a, id, salaryId);
  }

  @Post(':id/papers')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_FILE_BYTES } }))
  addPaper(
    @CurrentActor() a: CompanyActor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(paperSchema)) b: z.infer<typeof paperSchema>,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    if (!file) throw new BadRequestException('No file');
    if (!FILE_TYPES.includes(file.mimetype)) throw new BadRequestException('Use a PDF or a photo (JPG, PNG, WEBP, HEIC)');
    return this.employees.addPaper(a, id, file, b);
  }

  @Get(':id/papers/:paperId/url')
  paperUrl(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string, @Param('paperId', ParseUUIDPipe) paperId: string) {
    return this.employees.paperUrl(a, id, paperId);
  }

  @Delete(':id/papers/:paperId')
  removePaper(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string, @Param('paperId', ParseUUIDPipe) paperId: string) {
    return this.employees.removePaper(a, id, paperId);
  }
}

/** What every employee sees of HR: their own file, whatever their role. */
@Controller('hr/me')
@UseGuards(HrGuard)
export class OwnFileController {
  constructor(private readonly employees: EmployeesService) {}

  @Get()
  own(@CurrentActor() a: CompanyActor) {
    return this.employees.own(a);
  }

  @Patch()
  update(@CurrentActor() a: CompanyActor, @Body(new ZodPipe(ownSchema)) b: z.infer<typeof ownSchema>) {
    return this.employees.updateOwn(a, b);
  }

  @Get('papers/:paperId/url')
  async paperUrl(@CurrentActor() a: CompanyActor, @Param('paperId', ParseUUIDPipe) paperId: string) {
    return this.employees.paperUrl(a, await this.employees.ownId(a), paperId);
  }
}

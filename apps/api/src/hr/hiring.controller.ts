import { BadRequestException, Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { z } from 'zod';
import { CANDIDATE_SOURCES, CONTRACT_KINDS, OPENING_MAX, VERDICTS } from '@nova/shared';
import { FILE_TYPES, MAX_FILE_BYTES } from '../attachments/file-types';
import { CurrentActor, Roles, type CompanyActor } from '../auth/decorators';
import { ZodPipe } from '../common/zod.pipe';
import { day, positive } from '../finance/finance.controller';
import { HrGuard } from './hr.guard';
import { HiringService } from './hiring.service';

const text = (max: number) => z.string().trim().max(max).transform((s) => s || null).nullish().transform((s) => s ?? null);
const name = z.string().trim().min(2).max(120);
const phone = z
  .string()
  .trim()
  .max(40)
  .refine((s) => /^\+?[\d\s\-()]+$/.test(s) && s.replace(/\D/g, '').length >= 8, 'Not a phone number');
/** Sent beside a file, so an empty box arrives as an empty text. */
const amount = z.union([z.literal('').transform(() => null), z.coerce.number().pipe(positive)]).nullish();
const email = z.union([z.literal('').transform(() => null), z.string().trim().email().max(200)]).nullish();

const openingSchema = z
  .object({ title: name, orgUnitId: z.string().uuid().nullish(), wanted: z.number().int().min(1).max(OPENING_MAX), reason: z.string().trim().min(2).max(500), salaryFrom: positive.nullish(), salaryTo: positive.nullish() })
  .refine((b) => !b.salaryFrom || !b.salaryTo || b.salaryFrom <= b.salaryTo, 'The salary range is the wrong way round');
const decideSchema = z.object({ approve: z.boolean(), note: text(300) }).refine((b) => b.approve || b.note, 'Write why');
const noteSchema = z.object({ note: text(300) });
const candidateSchema = z.object({ name, phone, email, source: z.enum(CANDIDATE_SOURCES), expects: amount });
const friendSchema = z.object({ openingId: z.string().uuid(), name, phone, note: text(500) });
const interviewSchema = z.object({ interviewerId: z.string().uuid(), at: z.string().datetime({ offset: true }), place: z.string().trim().min(2).max(200) });
const endSchema = z.object({ stage: z.enum(['REJECTED', 'WITHDREW']), note: text(300) });
const offerSchema = z.object({ jobTitle: name, salary: positive, allowances: z.union([z.literal(0), positive]), startsOn: day, contractKind: z.enum(CONTRACT_KINDS), contractEnd: day.nullish() });
const endOfferSchema = z.object({ status: z.enum(['DECLINED', 'CANCELLED']), note: text(300) });
const answerSchema = z.object({ verdict: z.enum(VERDICTS), feedback: z.string().trim().min(2).max(1000) });

const cvFile = () => UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_FILE_BYTES, files: 1 } }));
function readable(file?: Express.Multer.File) {
  if (file && !FILE_TYPES.includes(file.mimetype)) throw new BadRequestException('Use a PDF or a photo (JPG, PNG, WEBP, HEIC)');
  return file;
}

/** Jobs, candidates and offers, for HR and the CEO. Managers ask for a job and follow it. */
@Controller('hr/hiring')
@UseGuards(HrGuard)
@Roles('HR')
export class HiringController {
  constructor(private readonly service: HiringService) {}

  @Roles('HR', 'GM', 'DIRECTOR', 'SALES_MANAGER', 'TEAM_LEADER')
  @Get()
  board(@CurrentActor() a: CompanyActor) {
    return this.service.board(a);
  }

  @Roles('HR', 'GM', 'DIRECTOR', 'SALES_MANAGER', 'TEAM_LEADER')
  @Post('jobs')
  ask(@CurrentActor() a: CompanyActor, @Body(new ZodPipe(openingSchema)) b: z.infer<typeof openingSchema>) {
    return this.service.ask(a, b);
  }

  @Get('jobs/:id')
  job(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.one(a, id);
  }

  @Roles('CEO')
  @Post('jobs/:id/decide')
  decide(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(decideSchema)) b: z.infer<typeof decideSchema>) {
    return this.service.decide(a, id, b.approve, b.note);
  }

  @Roles('HR', 'GM', 'DIRECTOR', 'SALES_MANAGER', 'TEAM_LEADER')
  @Post('jobs/:id/close')
  close(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(noteSchema)) b: z.infer<typeof noteSchema>) {
    return this.service.close(a, id, b.note);
  }

  @Post('jobs/:id/candidates')
  @cvFile()
  add(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(candidateSchema)) b: z.infer<typeof candidateSchema>, @UploadedFile() file?: Express.Multer.File) {
    return this.service.add(a, id, b, readable(file));
  }

  @Get('interviewers')
  interviewers(@CurrentActor() a: CompanyActor) {
    return this.service.interviewers(a);
  }

  @Post('interviews/:id/cancel')
  cancelInterview(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.cancelInterview(a, id);
  }

  @Get('candidates/:id')
  candidate(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.candidate(a, id);
  }

  @Patch('candidates/:id')
  update(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(candidateSchema.partial())) b: Partial<z.infer<typeof candidateSchema>>) {
    return this.service.update(a, id, b);
  }

  @Delete('candidates/:id')
  remove(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.remove(a, id);
  }

  @Post('candidates/:id/cv')
  @cvFile()
  setCv(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string, @UploadedFile() file?: Express.Multer.File) {
    if (!readable(file)) throw new BadRequestException('No file');
    return this.service.setCv(a, id, file!);
  }

  @Get('candidates/:id/cv/url')
  cv(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.cvUrl(a, id);
  }

  @Post('candidates/:id/notes')
  note(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(z.object({ text: z.string().trim().min(2).max(1000) }))) b: { text: string }) {
    return this.service.note(a, id, b.text);
  }

  @Post('candidates/:id/end')
  end(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(endSchema)) b: z.infer<typeof endSchema>) {
    return this.service.end(a, id, b.stage, b.note);
  }

  @Post('candidates/:id/reopen')
  reopen(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.reopen(a, id);
  }

  @Post('candidates/:id/interviews')
  book(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(interviewSchema)) b: z.infer<typeof interviewSchema>) {
    return this.service.book(a, id, b);
  }

  @Post('candidates/:id/offer')
  offer(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(offerSchema)) b: z.infer<typeof offerSchema>) {
    return this.service.offer(a, id, b);
  }

  @Roles('CEO')
  @Post('candidates/:id/offer/decide')
  decideOffer(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(decideSchema)) b: z.infer<typeof decideSchema>) {
    return this.service.decideOffer(a, id, b.approve, b.note);
  }

  @Post('candidates/:id/offer/end')
  endOffer(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(endOfferSchema)) b: z.infer<typeof endOfferSchema>) {
    return this.service.endOffer(a, id, b.status, b.note);
  }

  @Post('candidates/:id/hire')
  hire(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.hire(a, id);
  }
}

/** Open jobs for everyone: send a friend, and answer after an interview you held. */
@Controller('hr/me/hiring')
@UseGuards(HrGuard)
export class OwnHiringController {
  constructor(private readonly service: HiringService) {}

  @Get()
  own(@CurrentActor() a: CompanyActor) {
    return this.service.own(a);
  }

  @Post('friends')
  @cvFile()
  friend(@CurrentActor() a: CompanyActor, @Body(new ZodPipe(friendSchema)) b: z.infer<typeof friendSchema>, @UploadedFile() file?: Express.Multer.File) {
    return this.service.sendFriend(a, b, readable(file));
  }

  @Post('interviews/:id/answer')
  answer(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(answerSchema)) b: z.infer<typeof answerSchema>) {
    return this.service.answer(a, id, b);
  }

  @Get('interviews/:id/cv/url')
  cv(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.ownCv(a, id);
  }
}

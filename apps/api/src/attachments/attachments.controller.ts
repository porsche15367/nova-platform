import {
  BadRequestException,
  Controller,
  ForbiddenException,
  Get,
  Inject,
  NotFoundException,
  Param,
  Post,
  Query,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import type { Response } from 'express';
import { DB } from '../common/tokens';
import type { Db } from '../database/db';
import { attachments, deals } from '../database/schema';
import { hasRole } from '../auth/actor';
import { CurrentActor, Public, type CompanyActor } from '../auth/decorators';
import { AccessService } from '../leads/access.service';
import { StorageService } from './storage.service';

const ALLOWED = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/heic'];
const MAX_BYTES = 15 * 1024 * 1024;

@Controller('attachments')
export class AttachmentsController {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly storage: StorageService,
    private readonly access: AccessService,
  ) {}

  /** Upload one contract page. It stays unattached until the deal is saved with it. */
  @Post()
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_BYTES } }))
  async upload(@CurrentActor() a: CompanyActor, @UploadedFile() file?: Express.Multer.File) {
    if (!file) throw new BadRequestException('No file');
    if (!ALLOWED.includes(file.mimetype)) throw new BadRequestException('Use a PDF or a photo (JPG, PNG, WEBP, HEIC)');
    const key = `${a.companyId}/contracts/${randomUUID()}`;
    await this.storage.put(key, file.buffer, file.mimetype);
    const [row] = await this.db
      .insert(attachments)
      .values({
        companyId: a.companyId,
        storageKey: key,
        fileName: file.originalname.slice(0, 200),
        mimeType: file.mimetype,
        size: file.size,
        uploadedBy: a.userId,
      })
      .returning({ id: attachments.id, fileName: attachments.fileName });
    return row;
  }

  /** Short-lived link to a contract page, for people who can see the deal. */
  @Get(':id/url')
  async url(@CurrentActor() a: CompanyActor, @Param('id') id: string) {
    const [att] = await this.db
      .select()
      .from(attachments)
      .where(and(eq(attachments.id, id), eq(attachments.companyId, a.companyId)));
    if (!att) throw new NotFoundException();
    if (att.ownerType === 'deal' && att.ownerId) {
      const [deal] = await this.db.select().from(deals).where(eq(deals.id, att.ownerId));
      if (!deal || !(await this.access.canSeeDeal(a, deal))) throw new ForbiddenException();
    } else if (att.ownerType === 'client_payment') {
      if (!hasRole(a, 'CEO', 'GM', 'FINANCE')) throw new ForbiddenException();
    } else if (att.uploadedBy !== a.userId) {
      throw new ForbiddenException();
    }
    return { url: await this.storage.signedUrl(att.storageKey, att.fileName) };
  }

  /** Serves files in local development only; the link is signed and expires. */
  @Public()
  @Get('local')
  async local(@Query('key') key: string, @Query('exp') exp: string, @Query('sig') sig: string, @Res() res: Response) {
    const buf = await this.storage.readLocal(key, Number(exp), sig);
    if (!buf) throw new NotFoundException();
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(buf);
  }
}

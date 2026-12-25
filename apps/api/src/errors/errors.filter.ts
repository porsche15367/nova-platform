import { ArgumentsHost, Catch, HttpException } from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import type { Request } from 'express';
import type { Actor } from '../auth/actor';
import { reportError } from './error-tracking';

/** Answers as Nest does, and reports whatever is our fault (a 5xx). Refusals like a wrong password are not errors. */
@Catch()
export class ErrorsFilter extends BaseExceptionFilter {
  catch(error: unknown, host: ArgumentsHost) {
    if (host.getType() === 'http' && statusOf(error) >= 500) {
      const req = host.switchToHttp().getRequest<Request & { actor?: Actor }>();
      reportError(error, {
        method: req.method,
        route: (req.route as { path?: string } | undefined)?.path,
        userId: req.actor?.userId,
        companyId: req.actor?.companyId,
      });
    }
    super.catch(error, host);
  }
}

/** The status Nest will answer with. Body-parser and upload errors carry their own. */
function statusOf(error: unknown): number {
  if (error instanceof HttpException) return error.getStatus();
  const s = (error as { statusCode?: unknown } | null)?.statusCode;
  return typeof s === 'number' ? s : 500;
}

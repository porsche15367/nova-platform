import { Body, Controller, Get, HttpCode, Post, Put, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { ZodPipe } from '../common/zod.pipe';
import { env } from '../config/env';
import type { Actor } from './actor';
import { AuthService } from './auth.service';
import { SESSION_COOKIE } from './auth.guard';
import { CurrentActor, NoCompanyNeeded, Public } from './decorators';

const loginSchema = z.object({ email: z.string().email(), password: z.string().min(1).max(200) });
const passwordSchema = z.object({
  currentPassword: z.string().min(1).max(200),
  newPassword: z.string().min(10, 'At least 10 characters').max(200),
});
const prefsSchema = z.object({
  locale: z.enum(['en', 'ar']).optional(),
  theme: z.enum(['light', 'dark', 'system']).optional(),
});

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public()
  @Post('login')
  @HttpCode(200)
  async login(
    @Body(new ZodPipe(loginSchema)) body: z.infer<typeof loginSchema>,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.auth.checkIpRate(req.ip ?? 'unknown');
    const { token } = await this.auth.login(body.email, body.password, {
      ip: req.ip,
      userAgent: req.headers['user-agent'],
    });
    // The mobile app keeps the token in the Keychain/Keystore and sends it as Bearer. It gets no cookie,
    // so React Native's cookie jar never holds a second copy of the session.
    if (req.headers['x-client'] === 'mobile') return { ok: true, token };
    res.cookie(SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: env().NODE_ENV === 'production',
      maxAge: env().SESSION_DAYS * 86_400_000,
      path: '/',
    });
    return { ok: true };
  }

  @NoCompanyNeeded()
  @Post('logout')
  @HttpCode(200)
  async logout(@CurrentActor() actor: Actor, @Res({ passthrough: true }) res: Response) {
    await this.auth.logout(actor.sessionId);
    res.clearCookie(SESSION_COOKIE, { path: '/' });
    return { ok: true };
  }

  @NoCompanyNeeded()
  @Get('me')
  me(@CurrentActor() actor: Actor) {
    return this.auth.me(actor);
  }

  @NoCompanyNeeded()
  @Put('company')
  async switchCompany(
    @CurrentActor() actor: Actor,
    @Body(new ZodPipe(z.object({ companyId: z.string().uuid() }))) b: { companyId: string },
  ) {
    await this.auth.switchCompany(actor, b.companyId);
    return { ok: true };
  }

  /** Change your own password. Your other sessions are signed out; this one stays. */
  @NoCompanyNeeded()
  @Post('password')
  @HttpCode(200)
  async changePassword(@CurrentActor() actor: Actor, @Body(new ZodPipe(passwordSchema)) b: z.infer<typeof passwordSchema>) {
    await this.auth.changePassword(actor, b.currentPassword, b.newPassword);
    return { ok: true };
  }

  @NoCompanyNeeded()
  @Put('preferences')
  async prefs(@CurrentActor() actor: Actor, @Body(new ZodPipe(prefsSchema)) b: z.infer<typeof prefsSchema>) {
    await this.auth.updatePreferences(actor, b);
    return { ok: true };
  }
}

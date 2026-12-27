import { createHash } from 'node:crypto';
import { Logger } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import type Redis from 'ioredis';
import { env } from '../config/env';
import { tokenFromRequest } from '../auth/auth.guard';

const WINDOW_MS = 60_000;
const log = new Logger('RateLimit');

// One counter per window, made and given its expiry in one step.
const HIT =
  "local n = redis.call('incr', KEYS[1]) if n == 1 then redis.call('pexpire', KEYS[1], ARGV[1]) end return n";

/** The effective limit: env, or 600 a minute, off in tests unless a test turns it on. */
export function rateLimit(): number {
  const e = env();
  return e.RATE_LIMIT_PER_MINUTE ?? (e.NODE_ENV === 'test' ? 0 : 600);
}

/**
 * A ceiling on requests per sign-in, so a stolen session or a runaway script can't hammer exports, reports or
 * uploads. Counted per sign-in (the token's hash, never the token), or per address before sign-in. Sign-in itself
 * has its own, tighter limit. If Redis is down, requests pass: the limit must never take the API down with it.
 */
export function rateLimiter(redis: Redis) {
  return async (req: Request, res: Response, next: NextFunction) => {
    const limit = rateLimit();
    if (!limit || req.path === '/api/health' || req.path.startsWith('/api/socket.io')) return next();
    const token = tokenFromRequest(req);
    const who = token
      ? `s:${createHash('sha256').update(token).digest('base64url').slice(0, 22)}`
      : `ip:${req.ip ?? 'unknown'}`;
    const write = req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS';
    const max = write ? Math.max(1, Math.floor(limit / 5)) : limit;
    const window = Math.floor(Date.now() / WINDOW_MS);
    try {
      const n = Number(await redis.eval(HIT, 1, `rl:${write ? 'w' : 'r'}:${who}:${window}`, WINDOW_MS));
      if (n > max) {
        res.setHeader('Retry-After', String(Math.ceil(((window + 1) * WINDOW_MS - Date.now()) / 1000)));
        res
          .status(429)
          .json({
            statusCode: 429,
            code: 'TOO_MANY_REQUESTS',
            message: 'Too many requests. Wait a moment and try again.',
          });
        return;
      }
    } catch (e) {
      log.warn(`Rate limit skipped: ${(e as Error).message}`);
    }
    next();
  };
}

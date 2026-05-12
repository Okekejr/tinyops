import {
  Injectable,
  Inject,
  CanActivate,
  ExecutionContext,
  HttpStatus,
} from '@nestjs/common';
import type IORedis from 'ioredis';
import type { Request } from 'express';
import { AppException } from '../app-exception';
import { ErrorCode } from '@tinyops/shared';
import { logger } from '../logger';
import { BoundedMap } from '../bounded-map';
import { CACHE_NAMES } from '../cache-names';

const WINDOW_S = 60;
const MAX_HITS = 100;

const INCR_SCRIPT = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
return count
`;

const log = logger.child({ guard: 'ResendWebhookThrottle' });

@Injectable()
export class ResendWebhookThrottleGuard implements CanActivate {
  private readonly fallbackHits = new BoundedMap<string, { count: number; resetAt: number }>({
    maxSize: 500,
    ttlMs: Math.ceil(WINDOW_S * 1000 * 1.5),
    mode: 'count',
    name: CACHE_NAMES.THROTTLE_RESEND_WEBHOOK,
  });

  constructor(@Inject('REDIS') private readonly redis: IORedis | null) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>();
    const ip = request.ip ?? request.socket.remoteAddress ?? 'unknown';
    const key = `throttle:resend-webhook:${ip}`;

    if (this.redis) {
      return this.checkRedis(key, ip);
    }
    return this.checkFallback(key, ip);
  }

  private async checkRedis(key: string, ip: string): Promise<boolean> {
    try {
      const count = await this.redis!.eval(INCR_SCRIPT, 1, key, String(WINDOW_S)) as number;
      if (count > MAX_HITS) {
        const ttl = await this.redis!.ttl(key);
        log.warn({ ip, count, windowRemainingSec: Math.max(ttl, 1) }, 'Resend webhook rate limit enforced');
        throw new AppException({
          code: ErrorCode.RATE_LIMITED,
          message: 'Too many requests. Please try again shortly.',
          status: HttpStatus.TOO_MANY_REQUESTS,
          recoverable: true,
          recoveryHint: 'Webhook processing is rate-limited. Retry shortly.',
          details: { retryAfter: Math.max(ttl, 1), retryAfterMs: Math.max(ttl, 1) * 1000, retryAt: new Date(Date.now() + Math.max(ttl, 1) * 1000).toISOString() },
        });
      }
      return true;
    } catch (err) {
      if (err instanceof AppException) throw err;
      log.warn({ err, ip }, 'Redis failed, using fallback');
      return this.checkFallback(key, ip);
    }
  }

  private checkFallback(key: string, ip: string): boolean {
    const now = Date.now();
    const entry = this.fallbackHits.get(key);
    if (!entry || now > entry.resetAt) {
      this.fallbackHits.set(key, { count: 1, resetAt: now + WINDOW_S * 1000 });
      return true;
    }

    if (entry.count >= MAX_HITS) {
      const retryAfter = Math.ceil((entry.resetAt - now) / 1000);
      log.warn({ ip, count: entry.count, windowRemainingSec: retryAfter }, 'Resend webhook rate limit enforced');
      throw new AppException({
        code: ErrorCode.RATE_LIMITED,
        message: 'Too many requests. Please try again shortly.',
        status: HttpStatus.TOO_MANY_REQUESTS,
        recoverable: true,
        recoveryHint: 'Webhook processing is rate-limited. Retry shortly.',
        details: { retryAfter: Math.max(retryAfter, 1), retryAfterMs: Math.max(retryAfter, 1) * 1000, retryAt: new Date(Date.now() + Math.max(retryAfter, 1) * 1000).toISOString() },
      });
    }

    entry.count++;
    return true;
  }
}

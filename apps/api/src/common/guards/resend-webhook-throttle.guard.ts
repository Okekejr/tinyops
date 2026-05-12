import {
  Injectable,
  Inject,
  CanActivate,
  ExecutionContext,
  HttpStatus,
  OnModuleDestroy,
} from '@nestjs/common';
import type IORedis from 'ioredis';
import type { Request } from 'express';
import { AppException } from '../app-exception';
import { ErrorCode } from '@tinyops/shared';
import { logger } from '../logger';

const WINDOW_S = 60;
const MAX_HITS = 100;
const MAX_FALLBACK_ENTRIES = 500;
const CLEANUP_INTERVAL_MS = 5 * 60_000;

const INCR_SCRIPT = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
return count
`;

const log = logger.child({ guard: 'ResendWebhookThrottle' });

@Injectable()
export class ResendWebhookThrottleGuard implements CanActivate, OnModuleDestroy {
  private readonly fallbackHits = new Map<string, { count: number; resetAt: number }>();
  private readonly cleanupInterval: ReturnType<typeof setInterval>;

  constructor(@Inject('REDIS') private readonly redis: IORedis | null) {
    this.cleanupInterval = setInterval(() => {
      const now = Date.now();
      for (const [key, entry] of this.fallbackHits) {
        if (now > entry.resetAt) this.fallbackHits.delete(key);
      }
    }, CLEANUP_INTERVAL_MS);
  }

  onModuleDestroy(): void {
    clearInterval(this.cleanupInterval);
    this.fallbackHits.clear();
  }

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
    if (this.fallbackHits.size >= MAX_FALLBACK_ENTRIES) {
      const oldest = this.fallbackHits.keys().next().value;
      if (oldest) this.fallbackHits.delete(oldest);
    }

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

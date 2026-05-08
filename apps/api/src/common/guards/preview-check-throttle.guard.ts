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
import { logger } from '../logger';

const WINDOW_S = 60;
const MAX_HITS = 10;
const MAX_FALLBACK_ENTRIES = 500;
const CLEANUP_INTERVAL_MS = 5 * 60_000;

const INCR_SCRIPT = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
return count
`;

const log = logger.child({ guard: 'PreviewCheckThrottle' });

@Injectable()
export class PreviewCheckThrottleGuard implements CanActivate, OnModuleDestroy {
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
    const response = context.switchToHttp().getResponse();
    const userId = (request as any).user?.userId ?? request.ip ?? 'unknown';
    const key = `throttle:preview-check:${userId}`;

    if (this.redis) {
      return this.checkRedis(key, userId, response);
    }
    return this.checkFallback(key, userId, response);
  }

  private async checkRedis(key: string, userId: string, response: any): Promise<boolean> {
    try {
      const count = await this.redis!.eval(INCR_SCRIPT, 1, key, String(WINDOW_S)) as number;
      if (count > MAX_HITS) {
        const ttl = await this.redis!.ttl(key);
        const retryAfter = Math.max(ttl, 1);
        const retryAfterMs = retryAfter * 1000;
        response.setHeader('Retry-After', String(retryAfter));
        log.warn({ userId, count }, 'Preview check rate limit enforced');
        throw new AppException({
          code: 'RATE_LIMITED',
          message: 'Too many preview requests. Please wait before trying again.',
          status: HttpStatus.TOO_MANY_REQUESTS,
          details: { retryAfterMs },
          recoverable: true,
          recoveryHint: `Try again in ${retryAfter} seconds.`,
        });
      }
      return true;
    } catch (err) {
      if (err instanceof AppException) throw err;
      log.warn({ err, userId }, 'Redis failed, using fallback');
      return this.checkFallback(key, userId, response);
    }
  }

  private checkFallback(key: string, userId: string, response: any): boolean {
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
      const retryAfterMs = Math.max(retryAfter, 1) * 1000;
      response.setHeader('Retry-After', String(Math.max(retryAfter, 1)));
      log.warn({ userId, count: entry.count }, 'Preview check rate limit enforced');
      throw new AppException({
        code: 'RATE_LIMITED',
        message: 'Too many preview requests. Please wait before trying again.',
        status: HttpStatus.TOO_MANY_REQUESTS,
        details: { retryAfterMs },
        recoverable: true,
        recoveryHint: `Try again in ${Math.max(retryAfter, 1)} seconds.`,
      });
    }

    entry.count++;
    return true;
  }
}

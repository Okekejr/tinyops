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

const log = logger.child({ guard: 'AccountDeletionThrottle' });

const WINDOW_MS = 3_600_000;
const MAX_HITS = 5;

@Injectable()
export class AccountDeletionThrottleGuard implements CanActivate {
  private readonly fallbackHits = new BoundedMap<string, { count: number; resetAt: number }>({
    maxSize: 500,
    ttlMs: Math.ceil(WINDOW_MS * 1.5),
    mode: 'count',
    name: CACHE_NAMES.THROTTLE_ACCOUNT_DELETION,
  });

  constructor(@Inject('REDIS') private readonly redis: IORedis | null) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>();
    const ip = request.ip ?? request.socket.remoteAddress ?? 'unknown';
    const key = `confirm-deletion:${ip}`;

    if (this.redis) {
      return this.checkRedis(key);
    }
    return this.checkFallback(key);
  }

  private async checkRedis(key: string): Promise<boolean> {
    try {
      const redisKey = `throttle:${key}`;
      const count = await this.redis!.incr(redisKey);
      if (count === 1) {
        await this.redis!.expire(redisKey, Math.ceil(WINDOW_MS / 1000));
      }
      if (count > MAX_HITS) {
        const ttl = await this.redis!.ttl(redisKey);
        throw new AppException({
          code: ErrorCode.RATE_LIMITED,
          message: 'Too many attempts. Please try again later.',
          status: HttpStatus.TOO_MANY_REQUESTS,
          recoverable: true,
          recoveryHint: 'You can only attempt this a few times per hour. Come back shortly.',
          details: { retryAfter: Math.max(ttl, 1), retryAfterMs: Math.max(ttl, 1) * 1000, retryAt: new Date(Date.now() + Math.max(ttl, 1) * 1000).toISOString() },
        });
      }
      return true;
    } catch (error) {
      if (error instanceof AppException) throw error;
      log.warn({ err: error }, 'Redis failed, using fallback');
      return this.checkFallback(key);
    }
  }

  private checkFallback(key: string): boolean {
    const now = Date.now();
    const entry = this.fallbackHits.get(key);
    if (!entry || now > entry.resetAt) {
      this.fallbackHits.set(key, { count: 1, resetAt: now + WINDOW_MS });
      return true;
    }

    if (entry.count >= MAX_HITS) {
      const retryAfter = Math.ceil((entry.resetAt - now) / 1000);
      throw new AppException({
        code: ErrorCode.RATE_LIMITED,
        message: 'Too many attempts. Please try again later.',
        status: HttpStatus.TOO_MANY_REQUESTS,
        recoverable: true,
        recoveryHint: 'You can only attempt this a few times per hour. Come back shortly.',
        details: { retryAfter: Math.max(retryAfter, 1), retryAfterMs: Math.max(retryAfter, 1) * 1000, retryAt: new Date(Date.now() + Math.max(retryAfter, 1) * 1000).toISOString() },
      });
    }

    entry.count++;
    return true;
  }
}

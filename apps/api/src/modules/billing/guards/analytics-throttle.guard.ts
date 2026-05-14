import { Injectable, Inject, type CanActivate, type ExecutionContext, HttpStatus } from '@nestjs/common';
import type IORedis from 'ioredis';
import { BoundedMap } from '../../../common/bounded-map';
import { AppException } from '../../../common/app-exception';
import { CACHE_NAMES } from '../../../common/cache-names';
import { ErrorCode } from '@tinyops/shared';
import type { AuthenticatedRequest } from '../../auth/guards/jwt.guard';

const MAX_HITS = 60;
const WINDOW_S = 60;

@Injectable()
export class AnalyticsThrottleGuard implements CanActivate {
  private readonly fallbackMap = new BoundedMap<string, { count: number; resetAt: number }>({
    maxSize: 500,
    ttlMs: Math.ceil(WINDOW_S * 1000 * 1.5),
    mode: 'count',
    name: CACHE_NAMES.THROTTLE_ANALYTICS,
  });

  constructor(@Inject('REDIS') private readonly redis: IORedis | null) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const orgId = req.user.orgId;

    if (this.redis) {
      try {
        const key = `analytics:throttle:${orgId}`;
        const count = await this.redis.incr(key);
        if (count === 1) await this.redis.expire(key, WINDOW_S);
        if (count > MAX_HITS) {
          throw new AppException({
            code: ErrorCode.RATE_LIMITED,
            message: 'Too many analytics requests.',
            status: HttpStatus.TOO_MANY_REQUESTS,
            details: { orgId, limit: MAX_HITS, window: `${WINDOW_S}s` },
            recoverable: true,
            recoveryHint: `Org "${orgId}" exceeded ${MAX_HITS} analytics events per ${WINDOW_S}s.`,
          });
        }
      } catch (err) {
        if (err instanceof AppException) throw err;
        this.checkFallback(orgId);
      }
    } else {
      this.checkFallback(orgId);
    }

    return true;
  }

  private checkFallback(orgId: string): void {
    const now = Date.now();
    const entry = this.fallbackMap.get(orgId);

    if (!entry || now > entry.resetAt) {
      this.fallbackMap.set(orgId, { count: 1, resetAt: now + WINDOW_S * 1000 });
      return;
    }

    if (entry.count >= MAX_HITS) {
      throw new AppException({
        code: ErrorCode.RATE_LIMITED,
        message: 'Too many analytics requests.',
        status: HttpStatus.TOO_MANY_REQUESTS,
        details: { orgId, limit: MAX_HITS, window: `${WINDOW_S}s`, source: 'fallback' },
        recoverable: true,
        recoveryHint: `Org "${orgId}" exceeded ${MAX_HITS} analytics events per ${WINDOW_S}s (in-memory fallback).`,
      });
    }

    entry.count++;
    this.fallbackMap.set(orgId, entry);
  }
}

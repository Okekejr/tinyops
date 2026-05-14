import { Injectable, Inject } from '@nestjs/common';
import type IORedis from 'ioredis';
import { BoundedMap } from '../../common/bounded-map';
import { PLAN_LIMITS } from '@tinyops/shared';
import type { PlanType } from '@tinyops/shared';
import { logger } from '../../common/logger';

interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number | null;
}

@Injectable()
export class ApiKeyRateLimiter {
  private fallbackMap = new BoundedMap<string, { count: number; windowStart: number }>({
    maxSize: 500,
    ttlMs: 120_000,
    mode: 'count',
    name: 'api-key-rate-fallback',
  });
  private degraded = false;

  constructor(@Inject('REDIS') private readonly redis: IORedis | null) {}

  async checkLimit(keyId: string, orgPlan: PlanType, keyRateLimit: number | null): Promise<RateLimitResult> {
    const maxPerMinute = keyRateLimit ?? PLAN_LIMITS[orgPlan].maxApiCallsPerMinute;
    if (maxPerMinute === -1) return { allowed: true, remaining: -1, retryAfterSeconds: null };

    if (!this.redis) {
      return this.checkFallback(keyId, maxPerMinute, 60_000);
    }

    const redisKey = `api_rate:${keyId}`;
    const windowMs = 60_000;

    try {
      const [count, ttl] = await this.redis.eval(
        `local c = redis.call('INCR', KEYS[1])
         local t = redis.call('PTTL', KEYS[1])
         if t == -1 or t == -2 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) t = tonumber(ARGV[1]) end
         return {c, t}`,
        1, redisKey, windowMs,
      ) as [number, number];

      if (this.degraded) {
        this.degraded = false;
        logger.info({ keyId }, 'API key rate limiter recovered from fallback');
      }

      if (count > maxPerMinute) {
        return { allowed: false, remaining: 0, retryAfterSeconds: Math.ceil(ttl / 1000) };
      }

      return { allowed: true, remaining: maxPerMinute - count, retryAfterSeconds: null };
    } catch (err) {
      if (!this.degraded) {
        this.degraded = true;
        logger.warn({ err, keyId }, 'API key rate limiter falling back to in-memory');
      }
      return this.checkFallback(keyId, maxPerMinute, windowMs);
    }
  }

  private checkFallback(keyId: string, maxPerMinute: number, windowMs: number): RateLimitResult {
    const now = Date.now();
    const entry = this.fallbackMap.get(keyId);

    if (!entry || now - entry.windowStart > windowMs) {
      this.fallbackMap.set(keyId, { count: 1, windowStart: now });
      return { allowed: true, remaining: maxPerMinute - 1, retryAfterSeconds: null };
    }

    entry.count++;
    if (entry.count > maxPerMinute) {
      const retryMs = windowMs - (now - entry.windowStart);
      return { allowed: false, remaining: 0, retryAfterSeconds: Math.ceil(retryMs / 1000) };
    }

    return { allowed: true, remaining: maxPerMinute - entry.count, retryAfterSeconds: null };
  }
}

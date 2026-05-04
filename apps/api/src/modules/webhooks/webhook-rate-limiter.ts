import { Injectable, Inject, OnModuleDestroy, Logger } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import type IORedis from 'ioredis';

const RATE_LIMIT_SCRIPT = `
local current = redis.call('INCR', KEYS[1])
if current == 1 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
end
return current
`;

const MAX_FALLBACK_ENTRIES = 1000;
const CLEANUP_INTERVAL_MS = 5 * 60_000;
const HYSTERESIS_MS = 60_000;
const THROTTLE_LOG_MS = 60_000;

export type RateLimitMode = 'redis' | 'memory-fallback';

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
  mode: RateLimitMode;
}

@Injectable()
export class WebhookRateLimiter implements OnModuleDestroy {
  private readonly logger = new Logger(WebhookRateLimiter.name);
  private readonly fallbackCounters = new Map<
    string,
    { count: number; resetAt: number }
  >();
  private readonly degradedOrgs = new Map<string, number>();
  private readonly cleanupInterval: ReturnType<typeof setInterval>;
  private fallbackLoggedAt = 0;
  private usingFallback = false;
  private redisRestoredAt = 0;

  constructor(
    @Inject('REDIS') private readonly redis: IORedis | null,
    private readonly eventEmitter: EventEmitter2,
  ) {
    this.cleanupInterval = setInterval(
      () => this.evictStale(),
      CLEANUP_INTERVAL_MS,
    );
  }

  onModuleDestroy(): void {
    clearInterval(this.cleanupInterval);
    this.fallbackCounters.clear();
    this.degradedOrgs.clear();
  }

  async checkLimit(
    ruleId: string,
    maxPerMinute: number = 60,
    orgId?: string,
  ): Promise<RateLimitResult> {
    if (maxPerMinute === -1) {
      return {
        allowed: true,
        remaining: Number.MAX_SAFE_INTEGER,
        retryAfterSeconds: 0,
        mode: this.getMode(),
      };
    }

    if (!this.redis) {
      return this.checkFallback(ruleId, maxPerMinute, orgId);
    }

    try {
      const result = await this.checkRedis(ruleId, maxPerMinute);

      if (this.usingFallback) {
        const now = Date.now();
        if (!this.redisRestoredAt) {
          this.redisRestoredAt = now;
        }
        if (now - this.redisRestoredAt >= HYSTERESIS_MS) {
          this.usingFallback = false;
          this.redisRestoredAt = 0;
          this.fallbackCounters.clear();
          if (orgId) {
            this.eventEmitter.emit('system.recovered', {
              orgId,
              type: 'webhook-rate-limiter-recovered',
            });
          }
          this.degradedOrgs.clear();
        }
      }

      return result;
    } catch {
      return this.checkFallback(ruleId, maxPerMinute, orgId);
    }
  }

  getMode(): RateLimitMode {
    return this.usingFallback ? 'memory-fallback' : 'redis';
  }

  private async checkRedis(
    ruleId: string,
    maxPerMinute: number,
  ): Promise<RateLimitResult> {
    const key = `webhook:rate:${ruleId}`;
    const ttlMs = 60_000;

    const current = (await this.redis!.eval(
      RATE_LIMIT_SCRIPT,
      1,
      key,
      ttlMs.toString(),
    )) as number;

    const allowed = current <= maxPerMinute;
    const remaining = Math.max(0, maxPerMinute - current);

    let retryAfterSeconds = 0;
    if (!allowed) {
      const ttl = await this.redis!.pttl(key);
      retryAfterSeconds = Math.ceil(Math.max(0, ttl) / 1000);
    }

    return { allowed, remaining, retryAfterSeconds, mode: 'redis' };
  }

  private checkFallback(
    ruleId: string,
    maxPerMinute: number,
    orgId?: string,
  ): RateLimitResult {
    if (!this.usingFallback) {
      this.usingFallback = true;
      this.redisRestoredAt = 0;
    }

    this.logFallbackOnce(
      'Webhook rate limiter using in-memory fallback — Redis unavailable',
    );
    if (orgId) {
      this.emitDegradedForOrg(orgId);
    }

    this.evictIfFull();
    const now = Date.now();
    const entry = this.fallbackCounters.get(ruleId);

    if (!entry || now >= entry.resetAt) {
      this.fallbackCounters.set(ruleId, { count: 1, resetAt: now + 60_000 });
      return {
        allowed: true,
        remaining: maxPerMinute - 1,
        retryAfterSeconds: 0,
        mode: 'memory-fallback',
      };
    }

    entry.count++;
    const allowed = entry.count <= maxPerMinute;
    const remaining = Math.max(0, maxPerMinute - entry.count);
    const retryAfterSeconds = allowed
      ? 0
      : Math.ceil((entry.resetAt - now) / 1000);

    return { allowed, remaining, retryAfterSeconds, mode: 'memory-fallback' };
  }

  private evictStale(): void {
    const now = Date.now();
    for (const [key, val] of this.fallbackCounters) {
      if (now >= val.resetAt) this.fallbackCounters.delete(key);
    }
  }

  private evictIfFull(): void {
    if (this.fallbackCounters.size >= MAX_FALLBACK_ENTRIES) {
      const oldest = this.fallbackCounters.keys().next().value;
      if (oldest) this.fallbackCounters.delete(oldest);
    }
  }

  private logFallbackOnce(message: string): void {
    const now = Date.now();
    if (now - this.fallbackLoggedAt > THROTTLE_LOG_MS) {
      this.logger.warn(message);
      this.fallbackLoggedAt = now;
    }
  }

  private emitDegradedForOrg(orgId: string): void {
    const now = Date.now();
    const lastEmitted = this.degradedOrgs.get(orgId) ?? 0;
    if (now - lastEmitted <= THROTTLE_LOG_MS) return;

    if (this.degradedOrgs.size >= MAX_FALLBACK_ENTRIES) {
      const oldest = this.degradedOrgs.keys().next().value;
      if (oldest) this.degradedOrgs.delete(oldest);
    }

    this.degradedOrgs.set(orgId, now);
    this.eventEmitter.emit('system.degraded', {
      orgId,
      type: 'webhook-rate-limiter-degraded',
      message:
        'Webhook rate limiting is using a backup method. Your webhooks continue processing normally. This resolves automatically.',
    });
  }
}

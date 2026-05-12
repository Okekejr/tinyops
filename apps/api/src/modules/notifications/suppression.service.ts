import { Injectable, Inject } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import type IORedis from 'ioredis';
import { logger } from '../../common/logger';
import { BoundedMap } from '../../common/bounded-map';

const MAX_SENDS_PER_KEY = 3;
const RESEND_WINDOW_MS = 3_600_000;

@Injectable()
export class SuppressionService {
  private readonly fallbackCache: BoundedMap<string, number>;
  private readonly resendCounts: BoundedMap<string, { count: number; windowStart: number }>;
  private fallbackLoggedAt = 0;
  private degradedEmittedAt = 0;
  private isDegraded = false;
  private redisRestoredAt = 0;

  constructor(
    @Inject('REDIS') private readonly redis: IORedis | null,
    private readonly eventEmitter: EventEmitter2,
  ) {
    this.fallbackCache = new BoundedMap<string, number>({
      maxSize: 10_000,
      ttlMs: 4 * 3_600_000,
      mode: 'count',
      name: 'notification-suppression',
      onPressureWarning: (stats) => {
        logger.warn({ stats }, 'Notification suppression cache at 80% capacity');
      },
    });

    this.resendCounts = new BoundedMap<string, { count: number; windowStart: number }>({
      maxSize: 5_000,
      ttlMs: RESEND_WINDOW_MS,
      mode: 'count',
      name: 'notification-resend-counter',
    });
  }

  async isSuppressed(
    orgId: string,
    category: string,
    suppressionKey: string,
    windowMs: number = 3_600_000,
  ): Promise<{ suppressed: boolean; reason?: 'duplicate' | 'rate-capped' | 'none' }> {
    const key = `suppress:${orgId}:${category}:${suppressionKey}`;

    if (!this.redis) {
      this.logFallbackOnce('Redis unavailable — using in-memory suppression fallback');
      this.emitDegradedOnce(orgId);
      return this.checkFallback(key, windowMs);
    }

    const windowSeconds = Math.ceil(windowMs / 1000);

    try {
      const result = await this.redis.set(key, '1', 'EX', windowSeconds, 'NX');
      this.tryEmitRecovery(orgId);
      return result === 'OK'
        ? { suppressed: false, reason: 'none' }
        : { suppressed: true, reason: 'duplicate' };
    } catch (error) {
      logger.error({ error: String(error) }, 'Redis suppression check failed');
      this.logFallbackOnce('Falling back to in-memory suppression');
      this.emitDegradedOnce(orgId);
      return this.checkFallback(key, windowMs);
    }
  }

  getHealthStatus(): { status: 'healthy' | 'degraded'; cacheStats: { size: number; fillRatio: number } } {
    const stats = this.fallbackCache.getStats();
    return {
      status: this.isDegraded ? 'degraded' : 'healthy',
      cacheStats: { size: stats.entries, fillRatio: stats.fillRatio },
    };
  }

  private checkFallback(key: string, windowMs: number): { suppressed: boolean; reason?: 'duplicate' | 'rate-capped' | 'none' } {
    const expiresAt = this.fallbackCache.get(key);
    if (expiresAt && expiresAt > Date.now()) {
      return { suppressed: true, reason: 'duplicate' };
    }

    this.fallbackCache.set(key, Date.now() + windowMs);

    if (this.isRateCapped(key)) {
      return { suppressed: true, reason: 'rate-capped' };
    }

    return { suppressed: false, reason: 'none' };
  }

  private isRateCapped(key: string): boolean {
    const now = Date.now();
    const entry = this.resendCounts.get(key);

    if (!entry || now - entry.windowStart > RESEND_WINDOW_MS) {
      this.resendCounts.set(key, { count: 1, windowStart: now });
      return false;
    }

    entry.count++;
    this.resendCounts.set(key, entry);

    if (entry.count > MAX_SENDS_PER_KEY) {
      logger.error(
        { key, count: entry.count, maxAllowed: MAX_SENDS_PER_KEY },
        'Notification rate-capped: exceeded max sends per hour for this key',
      );
      return true;
    }

    return false;
  }

  private logFallbackOnce(message: string): void {
    const now = Date.now();
    if (now - this.fallbackLoggedAt > 60_000) {
      logger.warn(message);
      this.fallbackLoggedAt = now;
    }
  }

  private emitDegradedOnce(orgId: string): void {
    const now = Date.now();
    if (now - this.degradedEmittedAt > 60_000) {
      this.degradedEmittedAt = now;
      this.isDegraded = true;
      this.redisRestoredAt = 0;
      this.eventEmitter.emit('system.degraded', {
        orgId,
        type: 'notification-suppression',
        message: 'Notification deduplication is running in degraded mode. Notifications will still be delivered — some may appear more than once.',
      });
    }
  }

  private tryEmitRecovery(orgId: string): void {
    if (!this.isDegraded) return;

    const now = Date.now();
    if (!this.redisRestoredAt) {
      this.redisRestoredAt = now;
      return;
    }

    if (now - this.redisRestoredAt >= 60_000) {
      this.isDegraded = false;
      this.redisRestoredAt = 0;
      this.eventEmitter.emit('system.recovered', {
        orgId,
        type: 'notification-suppression-recovered',
      });
    }
  }
}

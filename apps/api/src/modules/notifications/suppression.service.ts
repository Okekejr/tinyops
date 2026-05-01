import { Injectable, Inject } from '@nestjs/common';
import type IORedis from 'ioredis';
import { logger } from '../../common/logger';

@Injectable()
export class SuppressionService {
  private readonly fallbackCache = new Map<string, number>();
  private lastEviction = Date.now();
  private fallbackLoggedAt = 0;

  constructor(@Inject('REDIS') private readonly redis: IORedis | null) {}

  async isSuppressed(
    orgId: string,
    category: string,
    suppressionKey: string,
    windowMs: number = 3_600_000,
  ): Promise<boolean> {
    const key = `suppress:${orgId}:${category}:${suppressionKey}`;

    if (!this.redis) {
      this.logFallbackOnce('Redis unavailable — using in-memory suppression fallback');
      return this.checkFallback(key, windowMs);
    }

    const windowSeconds = Math.ceil(windowMs / 1000);

    try {
      const result = await this.redis.set(key, '1', 'EX', windowSeconds, 'NX');
      return result !== 'OK';
    } catch (error) {
      logger.error({ error: String(error) }, 'Redis suppression check failed');
      this.logFallbackOnce('Falling back to in-memory suppression');
      return this.checkFallback(key, windowMs);
    }
  }

  private logFallbackOnce(message: string): void {
    const now = Date.now();
    if (now - this.fallbackLoggedAt > 60_000) {
      logger.warn(message);
      this.fallbackLoggedAt = now;
    }
  }

  private checkFallback(key: string, windowMs: number): boolean {
    this.evictStale();

    if (this.fallbackCache.size >= 10_000) {
      this.logFallbackOnce(
        'In-memory suppression cache full (10,000 keys) — suppressing to protect memory',
      );
      return true;
    }

    const expiresAt = this.fallbackCache.get(key);
    if (expiresAt && expiresAt > Date.now()) {
      return true;
    }
    this.fallbackCache.set(key, Date.now() + windowMs);
    return false;
  }

  private evictStale(): void {
    const now = Date.now();
    if (now - this.lastEviction < 60_000) return;
    this.lastEviction = now;
    for (const [key, expiresAt] of this.fallbackCache) {
      if (expiresAt <= now) this.fallbackCache.delete(key);
    }
  }
}

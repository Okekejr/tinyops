import type IORedis from 'ioredis';
import { logger } from './logger';

/**
 * Redis-backed state store with in-memory fallback.
 * Follows the suppression.service.ts pattern: Redis primary, bounded in-memory fallback,
 * throttled degradation logging.
 *
 * Dual-write: set() always writes to both Redis and fallback so a transient Redis GET
 * failure still returns data from the fallback.
 *
 * TTL invariant: get() only deletes fallback on Redis null when the connection has been
 * stable for 30s. During Redis flapping (recent connection failures), fallback is preserved
 * to protect in-flight state. The fallback still expires naturally via its own expiresAt
 * check in getFallback(), so stale data cannot leak beyond the original TTL.
 */
export class RedisStateStore<T> {
  private readonly fallback = new Map<string, { data: T; expiresAt: number }>();
  private fallbackLoggedAt = 0;
  private lastFailureAt = 0;
  private static readonly MAX_FALLBACK_SIZE = 500;
  private static readonly FLAP_WINDOW_MS = 30_000;

  constructor(
    private readonly redis: IORedis | null,
    private readonly prefix: string,
    private readonly defaultTtlSeconds: number,
  ) {}

  async set(key: string, value: T, ttlSeconds?: number): Promise<void> {
    const ttl = ttlSeconds ?? this.defaultTtlSeconds;

    this.setFallback(key, value, ttl);

    if (!this.redis) return;

    try {
      const serialized = JSON.stringify(value);
      await this.redis.setex(`${this.prefix}:${key}`, ttl, serialized);
    } catch {
      this.logFallbackOnce(`Redis SET failed for ${this.prefix} — using in-memory fallback`);
    }
  }

  async get(key: string): Promise<T | null> {
    if (!this.redis) {
      return this.getFallback(key);
    }

    try {
      const raw = await this.redis.get(`${this.prefix}:${key}`);
      if (!raw) {
        const isStable = Date.now() - this.lastFailureAt > RedisStateStore.FLAP_WINDOW_MS;
        if (isStable) {
          this.fallback.delete(key);
        }
        return null;
      }
      return JSON.parse(raw) as T;
    } catch {
      this.lastFailureAt = Date.now();
      this.logFallbackOnce(`Redis GET failed for ${this.prefix} — using in-memory fallback`);
      return this.getFallback(key);
    }
  }

  async delete(key: string): Promise<void> {
    this.fallback.delete(key);
    if (this.redis) {
      try {
        await this.redis.del(`${this.prefix}:${key}`);
      } catch {
        this.logFallbackOnce(`Redis DEL failed for ${this.prefix}:${key}`);
      }
    }
  }

  clear(): void {
    this.fallback.clear();
  }

  private setFallback(key: string, value: T, ttlSeconds: number): void {
    if (this.fallback.size >= RedisStateStore.MAX_FALLBACK_SIZE) {
      const oldest = this.fallback.keys().next().value;
      if (oldest) this.fallback.delete(oldest);
    }
    this.fallback.set(key, { data: value, expiresAt: Date.now() + ttlSeconds * 1000 });
  }

  private getFallback(key: string): T | null {
    const entry = this.fallback.get(key);
    if (!entry) return null;
    if (entry.expiresAt <= Date.now()) {
      this.fallback.delete(key);
      return null;
    }
    return entry.data;
  }

  private logFallbackOnce(message: string): void {
    const now = Date.now();
    if (now - this.fallbackLoggedAt > 60_000) {
      logger.warn(message);
      this.fallbackLoggedAt = now;
    }
  }
}

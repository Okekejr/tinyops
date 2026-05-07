import { Injectable, Inject, Optional } from '@nestjs/common';
import type IORedis from 'ioredis';
import { getDb, users, sessions } from '@tinyops/db';
import { eq } from 'drizzle-orm';
import { logger } from '../../common/logger';
import { AuditWriterService } from '../../common/services/audit-writer.service';

const REDIS_TTL_SECONDS = 86_400;
const MEMORY_CACHE_TTL_MS = 60_000;
const FAIL_CLOSED_THRESHOLD = 3;
const HEALTH_STALE_THRESHOLD_MS = 60_000;

const revocationLogger = logger.child({ module: 'revocation-store' });

interface CacheEntry<T> {
  data: T;
  expiresAt: number;
}

@Injectable()
export class RevocationStoreService {
  private readonly sessionCache = new Map<string, CacheEntry<boolean>>();
  private readonly invalidationCache = new Map<string, CacheEntry<Date | null>>();
  private static readonly MAX_CACHE_SIZE = 1000;

  private consecutiveFailures = 0;
  private lastSuccessfulDbCheck = new Date();
  private lastSuccessfulRedisCheck = new Date();
  private failClosedLoggedAt = 0;

  constructor(
    @Inject('REDIS') @Optional() private readonly redis: IORedis | null,
    private readonly auditWriter: AuditWriterService,
  ) {}

  async isRevoked(sessionId: string): Promise<boolean> {
    const redisResult = await this.getFromRedis<boolean>(`revocation:session:${sessionId}`);
    if (redisResult !== undefined) {
      this.recordSuccess('redis');
      return redisResult;
    }

    const memResult = this.getFromMemory(this.sessionCache, sessionId);
    if (memResult !== undefined) {
      return memResult;
    }

    try {
      const db = getDb();
      const [session] = await db
        .select({ revokedAt: sessions.revokedAt })
        .from(sessions)
        .where(eq(sessions.id, sessionId))
        .limit(1);
      const revoked = session !== undefined && session.revokedAt !== null;
      this.recordSuccess('db');
      this.setMemory(this.sessionCache, sessionId, revoked);
      return revoked;
    } catch (error) {
      return this.handleTotalFailure<boolean>(true, 'isRevoked', sessionId, error);
    }
  }

  async getTokenInvalidatedAt(userId: string): Promise<Date | null> {
    const redisResult = await this.getFromRedis<string | null>(`revocation:user-invalidated:${userId}`);
    if (redisResult !== undefined) {
      this.recordSuccess('redis');
      return redisResult ? new Date(redisResult) : null;
    }

    const memResult = this.getFromMemory(this.invalidationCache, userId);
    if (memResult !== undefined) {
      return memResult;
    }

    try {
      const db = getDb();
      const [user] = await db
        .select({ tokenInvalidatedAt: users.tokenInvalidatedAt })
        .from(users)
        .where(eq(users.id, userId))
        .limit(1);
      const value = user?.tokenInvalidatedAt ?? null;
      this.recordSuccess('db');
      this.setMemory(this.invalidationCache, userId, value);
      return value;
    } catch (error) {
      return this.handleTotalFailure<Date | null>(new Date(), 'getTokenInvalidatedAt', userId, error);
    }
  }

  async writeRevocationToCache(sessionId: string): Promise<void> {
    this.setMemory(this.sessionCache, sessionId, true);
    await this.setRedis(`revocation:session:${sessionId}`, JSON.stringify(true));
  }

  async writeInvalidationToCache(userId: string, at: Date): Promise<void> {
    this.setMemory(this.invalidationCache, userId, at);
    await this.setRedis(`revocation:user-invalidated:${userId}`, JSON.stringify(at.toISOString()));
  }

  async bustSessionCache(sessionId: string): Promise<void> {
    this.sessionCache.delete(sessionId);
    await this.deleteRedis(`revocation:session:${sessionId}`);
  }

  async bustInvalidationCache(userId: string): Promise<void> {
    this.invalidationCache.delete(userId);
    await this.deleteRedis(`revocation:user-invalidated:${userId}`);
  }

  getHealthStatus(): { status: 'healthy' | 'degraded'; lastDbCheck: string; lastRedisCheck: string } {
    const now = Date.now();
    const dbStale = now - this.lastSuccessfulDbCheck.getTime() > HEALTH_STALE_THRESHOLD_MS;
    const redisStale = now - this.lastSuccessfulRedisCheck.getTime() > HEALTH_STALE_THRESHOLD_MS;
    const tooManyFailures = this.consecutiveFailures >= FAIL_CLOSED_THRESHOLD;

    const status = (dbStale || redisStale || tooManyFailures) ? 'degraded' : 'healthy';

    return {
      status,
      lastDbCheck: this.lastSuccessfulDbCheck.toISOString(),
      lastRedisCheck: this.lastSuccessfulRedisCheck.toISOString(),
    };
  }

  private async getFromRedis<T>(key: string): Promise<T | undefined> {
    if (!this.redis) return undefined;
    try {
      const raw = await this.redis.get(key);
      if (raw === null) return undefined;
      return JSON.parse(raw) as T;
    } catch {
      return undefined;
    }
  }

  private async setRedis(key: string, value: string): Promise<void> {
    if (!this.redis) return;
    try {
      await this.redis.setex(key, REDIS_TTL_SECONDS, value);
    } catch {
      revocationLogger.warn('Redis SET failed for key %s', key);
    }
  }

  private async deleteRedis(key: string): Promise<void> {
    if (!this.redis) return;
    try {
      await this.redis.del(key);
    } catch {
      revocationLogger.warn('Redis DEL failed for key %s', key);
    }
  }

  private getFromMemory<T>(cache: Map<string, CacheEntry<T>>, key: string): T | undefined {
    const entry = cache.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt <= Date.now()) {
      cache.delete(key);
      return undefined;
    }
    return entry.data;
  }

  private setMemory<T>(cache: Map<string, CacheEntry<T>>, key: string, value: T): void {
    if (cache.size >= RevocationStoreService.MAX_CACHE_SIZE) {
      const oldest = cache.keys().next().value;
      if (oldest) cache.delete(oldest);
    }
    cache.set(key, { data: value, expiresAt: Date.now() + MEMORY_CACHE_TTL_MS });
  }

  private recordSuccess(source: 'redis' | 'db'): void {
    this.consecutiveFailures = 0;
    if (source === 'db') this.lastSuccessfulDbCheck = new Date();
    if (source === 'redis') this.lastSuccessfulRedisCheck = new Date();
  }

  private handleTotalFailure<T>(failClosedValue: T, operation: string, key: string, error: unknown): T {
    this.consecutiveFailures++;

    if (this.consecutiveFailures < FAIL_CLOSED_THRESHOLD) {
      revocationLogger.warn(
        { err: error, operation, key, consecutiveFailures: this.consecutiveFailures },
        'Revocation check failed, failing closed (below error-escalation threshold)',
      );
      return failClosedValue;
    }

    const now = Date.now();
    if (now - this.failClosedLoggedAt > 60_000) {
      revocationLogger.error(
        { err: error, operation, key, consecutiveFailures: this.consecutiveFailures },
        'Revocation check failing closed — both Redis and DB unreachable',
      );
      this.failClosedLoggedAt = now;

      this.auditWriter.write({
        orgId: 'system',
        actorId: null,
        action: 'security.revocation_fail_closed',
        resourceType: 'auth',
        resourceId: key,
        resourceName: null,
        metadata: { operation, consecutiveFailures: this.consecutiveFailures },
      }).catch(err => revocationLogger.warn({ err }, 'Failed to write fail-closed audit event'));
    }

    return failClosedValue;
  }
}

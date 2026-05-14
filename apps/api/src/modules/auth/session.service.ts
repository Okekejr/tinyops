import { Injectable, Inject, HttpStatus } from '@nestjs/common';
import { UAParser } from 'ua-parser-js';
import type IORedis from 'ioredis';
import { getDb, sessions } from '@tinyops/db';
import { eq, and, or, isNull, isNotNull, lt, ne, desc, inArray } from 'drizzle-orm';
import { AppException } from '../../common/app-exception';

@Injectable()
export class SessionService {
  constructor(@Inject('REDIS') private readonly redis: IORedis | null) {}
  async create(data: { userId: string; orgId: string; userAgent: string; ip: string }): Promise<{ id: string }> {
    const parsed = new UAParser(data.userAgent);
    const browser = parsed.getBrowser().name ?? 'Unknown';
    const os = parsed.getOS().name ?? 'Unknown';
    const deviceName = `${browser} on ${os}`;

    const db = getDb();
    const [session] = await db.insert(sessions).values({
      userId: data.userId,
      orgId: data.orgId,
      browser,
      os,
      deviceName,
      ip: data.ip,
    }).returning({ id: sessions.id });

    return { id: session.id };
  }

  async listActive(userId: string) {
    const db = getDb();
    return db.select({
      id: sessions.id,
      browser: sessions.browser,
      os: sessions.os,
      deviceName: sessions.deviceName,
      lastActiveAt: sessions.lastActiveAt,
      createdAt: sessions.createdAt,
    }).from(sessions)
      .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)))
      .orderBy(desc(sessions.lastActiveAt))
      .limit(50);
  }

  async getSessionWithIp(sessionId: string, userId: string) {
    const db = getDb();
    const [session] = await db.select({
      id: sessions.id,
      ip: sessions.ip,
      browser: sessions.browser,
      os: sessions.os,
      deviceName: sessions.deviceName,
      lastActiveAt: sessions.lastActiveAt,
      createdAt: sessions.createdAt,
    }).from(sessions)
      .where(and(eq(sessions.id, sessionId), eq(sessions.userId, userId)))
      .limit(1);
    return session ?? null;
  }

  async revoke(sessionId: string, userId: string): Promise<void> {
    const db = getDb();
    const result = await db.update(sessions)
      .set({ revokedAt: new Date() })
      .where(and(eq(sessions.id, sessionId), eq(sessions.userId, userId)))
      .returning({ id: sessions.id });

    if (result.length === 0) {
      throw new AppException({ code: 'NOT_FOUND', message: 'Session not found', status: HttpStatus.NOT_FOUND, recoverable: false });
    }
  }

  async revokeAll(userId: string, exceptSessionId?: string): Promise<number> {
    const db = getDb();
    const conditions = [eq(sessions.userId, userId), isNull(sessions.revokedAt)];
    if (exceptSessionId) conditions.push(ne(sessions.id, exceptSessionId));

    const result = await db.update(sessions)
      .set({ revokedAt: new Date() })
      .where(and(...conditions))
      .returning({ id: sessions.id });

    return result.length;
  }

  async getLastLogin(userId: string): Promise<{ createdAt: Date; deviceName: string | null } | null> {
    const db = getDb();
    const [latest] = await db.select({ createdAt: sessions.createdAt, deviceName: sessions.deviceName })
      .from(sessions).where(eq(sessions.userId, userId))
      .orderBy(desc(sessions.createdAt)).limit(1);
    return latest ?? null;
  }

  async cleanupOldSessions(): Promise<number> {
    const db = getDb();
    const revocationCutoff = new Date(Date.now() - 90 * 24 * 3600_000);
    const expiryCutoff = new Date(Date.now() - 180 * 24 * 3600_000);

    const stale = await db.select({ id: sessions.id }).from(sessions)
      .where(
        or(
          and(isNotNull(sessions.revokedAt), lt(sessions.revokedAt, revocationCutoff)),
          and(isNull(sessions.revokedAt), lt(sessions.createdAt, expiryCutoff)),
        ),
      )
      .limit(10_000);
    if (stale.length === 0) return 0;
    const result = await db.delete(sessions)
      .where(inArray(sessions.id, stale.map(s => s.id)))
      .returning({ id: sessions.id });
    return result.length;
  }

  async getCleanupHealth(): Promise<{
    status: 'operational' | 'delayed' | 'unknown';
    lastRunAt: string | null;
    lastCleaned: number | null;
    timedOut: boolean;
    message: string;
  }> {
    if (!this.redis) return { status: 'unknown', lastRunAt: null, lastCleaned: null, timedOut: false, message: 'Redis unavailable' };

    const raw = await this.redis.get('session-cleanup:last-run').catch(() => null);
    if (!raw) return { status: 'unknown', lastRunAt: null, lastCleaned: null, timedOut: false, message: 'No recent cleanup data' };

    let data: { completedAt: number; cleaned: number; iterations: number; timedOut: boolean; hitLimit: boolean };
    try {
      data = JSON.parse(raw);
    } catch {
      return { status: 'unknown', lastRunAt: null, lastCleaned: null, timedOut: false, message: 'Corrupted cleanup data' };
    }

    const timedOut = data.timedOut || data.hitLimit;
    const status = timedOut ? 'delayed' : 'operational';
    const message = timedOut
      ? 'Session cleanup is running slower than expected. Expired sessions may take longer to be revoked.'
      : `Last cleanup completed normally — ${data.cleaned} sessions removed.`;

    return {
      status,
      lastRunAt: new Date(data.completedAt).toISOString(),
      lastCleaned: data.cleaned,
      timedOut,
      message,
    };
  }
}

import { Injectable, HttpStatus } from '@nestjs/common';
import { getDb, apiKeys } from '@tinyops/db';
import { eq, and, isNull, desc, sql } from 'drizzle-orm';
import { randomBytes, createHash } from 'crypto';
import { AppException } from '../../common/app-exception';
import { PLAN_LIMITS } from '@tinyops/shared';
import type { PlanType, ApiKeyScope } from '@tinyops/shared';
import { logger } from '../../common/logger';

const KEY_PREFIX = 'to_live_';

@Injectable()
export class ApiKeysService {
  generateKey(): { fullKey: string; prefix: string; hash: string } {
    const raw = randomBytes(32).toString('hex');
    const fullKey = `${KEY_PREFIX}${raw}`;
    const prefix = `${KEY_PREFIX}${raw.slice(0, 4)}`;
    const hash = createHash('sha256').update(fullKey).digest('hex');
    return { fullKey, prefix, hash };
  }

  async create(
    orgId: string,
    userId: string,
    input: { name: string; description?: string; scope: ApiKeyScope; expiresInDays?: number | null; rateLimit?: number | null },
    orgPlan: PlanType,
  ) {
    await this.enforceKeyLimit(orgId, orgPlan);

    const { fullKey, prefix, hash } = this.generateKey();
    const db = getDb();

    const expiresAt = input.expiresInDays
      ? new Date(Date.now() + input.expiresInDays * 24 * 60 * 60 * 1000)
      : null;

    const [created] = await db.insert(apiKeys).values({
      orgId,
      createdBy: userId,
      name: input.name,
      description: input.description ?? null,
      prefix,
      keyHash: hash,
      scope: input.scope,
      expiresAt,
      rateLimit: input.rateLimit ?? null,
    }).returning({
      id: apiKeys.id,
      name: apiKeys.name,
      prefix: apiKeys.prefix,
      scope: apiKeys.scope,
      expiresAt: apiKeys.expiresAt,
      createdAt: apiKeys.createdAt,
    });

    return { ...created, key: fullKey };
  }

  async validateKey(key: string): Promise<{ id: string; orgId: string; scope: ApiKeyScope; rateLimit: number | null; rejected?: 'expired' | 'revoked' } | null> {
    if (!key.startsWith(KEY_PREFIX)) return null;
    if (!/^to_live_[a-f0-9]{64}$/.test(key)) return null;

    const hash = createHash('sha256').update(key).digest('hex');
    const db = getDb();

    const [found] = await db
      .select({
        id: apiKeys.id,
        orgId: apiKeys.orgId,
        scope: apiKeys.scope,
        rateLimit: apiKeys.rateLimit,
        expiresAt: apiKeys.expiresAt,
        revokedAt: apiKeys.revokedAt,
      })
      .from(apiKeys)
      .where(eq(apiKeys.keyHash, hash))
      .limit(1);

    if (!found) return null;
    if (found.revokedAt) return { id: found.id, orgId: found.orgId, scope: found.scope as ApiKeyScope, rateLimit: found.rateLimit, rejected: 'revoked' };
    if (found.expiresAt && found.expiresAt < new Date()) return { id: found.id, orgId: found.orgId, scope: found.scope as ApiKeyScope, rateLimit: found.rateLimit, rejected: 'expired' };

    void db.update(apiKeys)
      .set({ lastUsedAt: new Date() })
      .where(eq(apiKeys.id, found.id))
      .catch((err) => logger.error({ err, keyId: found.id }, 'Failed to update lastUsedAt'));

    return { id: found.id, orgId: found.orgId, scope: found.scope as ApiKeyScope, rateLimit: found.rateLimit };
  }

  async listByOrg(orgId: string) {
    const db = getDb();
    return db
      .select({
        id: apiKeys.id,
        name: apiKeys.name,
        description: apiKeys.description,
        prefix: apiKeys.prefix,
        scope: apiKeys.scope,
        expiresAt: apiKeys.expiresAt,
        lastUsedAt: apiKeys.lastUsedAt,
        revokedAt: apiKeys.revokedAt,
        rateLimit: apiKeys.rateLimit,
        createdAt: apiKeys.createdAt,
      })
      .from(apiKeys)
      .where(eq(apiKeys.orgId, orgId))
      .orderBy(desc(apiKeys.createdAt))
      .limit(50);
  }

  async revoke(id: string, orgId: string) {
    const db = getDb();
    const [revoked] = await db
      .update(apiKeys)
      .set({ revokedAt: new Date() })
      .where(and(eq(apiKeys.id, id), eq(apiKeys.orgId, orgId), isNull(apiKeys.revokedAt)))
      .returning();

    if (!revoked) {
      throw new AppException({ code: 'NOT_FOUND', message: 'API key not found or already revoked', status: HttpStatus.NOT_FOUND, recoverable: false });
    }
    return revoked;
  }

  async rotate(id: string, orgId: string): Promise<{ newKey: string; prefix: string }> {
    const db = getDb();
    const { fullKey, prefix, hash } = this.generateKey();

    const [rotated] = await db
      .update(apiKeys)
      .set({ keyHash: hash, prefix })
      .where(and(eq(apiKeys.id, id), eq(apiKeys.orgId, orgId), isNull(apiKeys.revokedAt)))
      .returning();

    if (!rotated) {
      throw new AppException({ code: 'NOT_FOUND', message: 'API key not found or revoked', status: HttpStatus.NOT_FOUND, recoverable: false });
    }

    return { newKey: fullKey, prefix };
  }

  private async enforceKeyLimit(orgId: string, orgPlan: PlanType) {
    const limits = PLAN_LIMITS[orgPlan];
    const maxKeys = limits.maxApiKeys;
    if (maxKeys === -1) return;

    const db = getDb();
    const [{ count }] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(apiKeys)
      .where(and(eq(apiKeys.orgId, orgId), isNull(apiKeys.revokedAt)));

    if (count >= maxKeys) {
      throw new AppException({
        code: 'PLAN_LIMIT_EXCEEDED',
        message: `You've reached the ${maxKeys} API key limit on the ${orgPlan} plan. Upgrade or revoke existing keys.`,
        status: HttpStatus.FORBIDDEN,
        details: { resource: 'api_keys' },
      });
    }
  }
}

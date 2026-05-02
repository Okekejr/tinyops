import { Injectable, Inject } from '@nestjs/common';
import { createHmac, randomBytes, timingSafeEqual } from 'crypto';
import type IORedis from 'ioredis';
import { eq, sql, desc, and, gte } from 'drizzle-orm';
import { getDb, organizations, policyWebhookDeliveries } from '@tinyops/db';
import { encrypt, decrypt } from '../integrations/credential-encryption';
import { logger as rootLogger } from '../../common/logger';

const log = rootLogger.child({ service: 'PolicyWebhookService' });

const MAX_DEDUP_ENTRIES = 10_000;
const DEDUP_TTL_MS = 10 * 60 * 1000;
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX = 120;

const RATE_LIMIT_SCRIPT = `
local current = redis.call('INCR', KEYS[1])
if current == 1 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
end
return current
`;

interface DeliveryInput {
  orgId: string;
  status: string;
  statusCode: number;
  event?: string | null;
  action?: string | null;
  repo?: string | null;
  prNumber?: number | null;
  requestHeaders?: Record<string, string> | null;
  requestBodySize?: number | null;
  sourceIp?: string | null;
  deliveryId?: string | null;
  rejectReason?: string | null;
  signatureValid?: string | null;
}

@Injectable()
export class PolicyWebhookService {
  private readonly dedupMap = new Map<string, number>();

  constructor(@Inject('REDIS') private readonly redis: IORedis | null) {}

  async generateSecret(orgId: string): Promise<string> {
    const plaintext = randomBytes(32).toString('hex');
    const encrypted = encrypt(plaintext);
    const db = getDb();

    const [updated] = await db
      .update(organizations)
      .set({
        policyWebhookSecret: encrypted,
        policySecretConfiguredAt: new Date(),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(organizations.id, orgId),
          sql`${organizations.policyWebhookSecret} IS NULL`,
        ),
      )
      .returning();

    if (!updated) {
      return '';
    }

    return plaintext;
  }

  async rotateSecret(
    orgId: string,
    gracePeriodHours: number,
  ): Promise<{ newSecret: string; oldSecretExpiresAt: Date }> {
    const db = getDb();
    const [org] = await db
      .select({ policyWebhookSecret: organizations.policyWebhookSecret, updatedAt: organizations.updatedAt })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);

    const newPlaintext = randomBytes(32).toString('hex');
    const newEncrypted = encrypt(newPlaintext);
    const expiresAt = new Date(
      Date.now() + gracePeriodHours * 60 * 60 * 1000,
    );

    const [updated] = await db
      .update(organizations)
      .set({
        policyWebhookSecret: newEncrypted,
        previousPolicyWebhookSecret: org?.policyWebhookSecret ?? null,
        previousPolicySecretExpiresAt: expiresAt,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(organizations.id, orgId),
          org?.updatedAt
            ? eq(organizations.updatedAt, org.updatedAt)
            : sql`true`,
        ),
      )
      .returning({ id: organizations.id });

    if (!updated) {
      throw new Error('Concurrent secret rotation detected — retry');
    }

    return { newSecret: newPlaintext, oldSecretExpiresAt: expiresAt };
  }

  async getDecryptedSecret(orgId: string): Promise<{
    current: string | null;
    previous: string | null;
    previousExpiresAt: Date | null;
  }> {
    const db = getDb();
    const [org] = await db
      .select({
        policyWebhookSecret: organizations.policyWebhookSecret,
        previousPolicyWebhookSecret:
          organizations.previousPolicyWebhookSecret,
        previousPolicySecretExpiresAt:
          organizations.previousPolicySecretExpiresAt,
      })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);

    if (!org) return { current: null, previous: null, previousExpiresAt: null };

    let current: string | null = null;
    if (org.policyWebhookSecret) {
      try {
        current = decrypt(org.policyWebhookSecret);
      } catch (err) {
        log.fatal(
          { orgId, err: String(err) },
          'Failed to decrypt policy webhook secret — ENCRYPTION_KEY may be corrupted',
        );
        throw err;
      }
    }

    let previous: string | null = null;
    const previousExpiresAt = org.previousPolicySecretExpiresAt ?? null;
    if (
      org.previousPolicyWebhookSecret &&
      previousExpiresAt &&
      previousExpiresAt > new Date()
    ) {
      try {
        previous = decrypt(org.previousPolicyWebhookSecret);
      } catch {
        previous = null;
      }
    }

    return { current, previous, previousExpiresAt };
  }

  verifySignature(
    rawBody: Buffer,
    signature: string,
    secret: string,
  ): boolean {
    const expected =
      'sha256=' +
      createHmac('sha256', secret).update(rawBody).digest('hex');
    const sigBuf = Buffer.from(signature);
    const expBuf = Buffer.from(expected);
    if (sigBuf.length !== expBuf.length) return false;
    return timingSafeEqual(sigBuf, expBuf);
  }

  async checkRateLimit(orgId: string): Promise<{
    allowed: boolean;
    remaining: number;
    retryAfterSeconds: number;
  }> {
    if (!this.redis) {
      return { allowed: true, remaining: RATE_LIMIT_MAX, retryAfterSeconds: 0 };
    }

    const key = `policy-webhook:rate:${orgId}`;
    const current = (await this.redis.eval(
      RATE_LIMIT_SCRIPT,
      1,
      key,
      RATE_LIMIT_WINDOW_MS.toString(),
    )) as number;

    const allowed = current <= RATE_LIMIT_MAX;
    const remaining = Math.max(0, RATE_LIMIT_MAX - current);

    let retryAfterSeconds = 0;
    if (!allowed) {
      const ttl = await this.redis.pttl(key);
      retryAfterSeconds = Math.ceil(Math.max(0, ttl) / 1000);
    }

    return { allowed, remaining, retryAfterSeconds };
  }

  async logDelivery(delivery: DeliveryInput): Promise<void> {
    try {
      const db = getDb();
      await db.insert(policyWebhookDeliveries).values({
        orgId: delivery.orgId,
        status: delivery.status,
        statusCode: delivery.statusCode,
        event: delivery.event ?? null,
        action: delivery.action ?? null,
        repo: delivery.repo ?? null,
        prNumber: delivery.prNumber ?? null,
        requestHeaders: delivery.requestHeaders ?? null,
        requestBodySize: delivery.requestBodySize ?? null,
        sourceIp: delivery.sourceIp ?? null,
        deliveryId: delivery.deliveryId ?? null,
        rejectReason: delivery.rejectReason ?? null,
        signatureValid: delivery.signatureValid ?? null,
      });
    } catch (err) {
      log.warn({ err: String(err) }, 'Failed to log policy webhook delivery');
    }
  }

  async getDeliveries(
    orgId: string,
    limit: number,
    offset: number,
  ) {
    const db = getDb();
    const capped = Math.min(limit, 100);
    const rows = await db
      .select()
      .from(policyWebhookDeliveries)
      .where(eq(policyWebhookDeliveries.orgId, orgId))
      .orderBy(desc(policyWebhookDeliveries.receivedAt))
      .limit(capped)
      .offset(offset);

    const [countRow] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(policyWebhookDeliveries)
      .where(eq(policyWebhookDeliveries.orgId, orgId));

    return { data: rows, total: countRow?.count ?? 0 };
  }

  async getDeliveryStats(orgId: string, days: number) {
    const db = getDb();
    const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);

    const [stats] = await db
      .select({
        total: sql<number>`count(*)::int`,
        successful: sql<number>`count(*) filter (where ${policyWebhookDeliveries.status} = 'accepted')::int`,
        failed: sql<number>`count(*) filter (where ${policyWebhookDeliveries.status} = 'rejected')::int`,
      })
      .from(policyWebhookDeliveries)
      .where(
        and(
          eq(policyWebhookDeliveries.orgId, orgId),
          gte(policyWebhookDeliveries.receivedAt, since),
        ),
      );

    const dailyRows = await db
      .select({
        day: sql<string>`date_trunc('day', ${policyWebhookDeliveries.receivedAt})::text`,
        count: sql<number>`count(*)::int`,
      })
      .from(policyWebhookDeliveries)
      .where(
        and(
          eq(policyWebhookDeliveries.orgId, orgId),
          gte(policyWebhookDeliveries.receivedAt, since),
        ),
      )
      .groupBy(
        sql`date_trunc('day', ${policyWebhookDeliveries.receivedAt})`,
      )
      .orderBy(
        sql`date_trunc('day', ${policyWebhookDeliveries.receivedAt})`,
      );

    const dailyVolume = dailyRows.map((r) => r.count);

    return {
      total: stats?.total ?? 0,
      successful: stats?.successful ?? 0,
      failed: stats?.failed ?? 0,
      avgResponseMs: 0,
      dailyVolume,
    };
  }

  async getLastDelivery(orgId: string) {
    const db = getDb();
    const [row] = await db
      .select({ receivedAt: policyWebhookDeliveries.receivedAt })
      .from(policyWebhookDeliveries)
      .where(eq(policyWebhookDeliveries.orgId, orgId))
      .orderBy(desc(policyWebhookDeliveries.receivedAt))
      .limit(1);

    return row ? { receivedAt: row.receivedAt.toISOString() } : null;
  }

  async isDuplicate(orgId: string, deliveryId: string): Promise<boolean> {
    const key = `policy-webhook:dedup:${orgId}:${deliveryId}`;

    if (this.redis) {
      const exists = await this.redis.exists(key);
      return exists === 1;
    }

    const ts = this.dedupMap.get(key);
    if (ts === undefined) return false;
    if (Date.now() - ts > DEDUP_TTL_MS) {
      this.dedupMap.delete(key);
      return false;
    }
    return true;
  }

  async markProcessed(orgId: string, deliveryId: string): Promise<void> {
    const key = `policy-webhook:dedup:${orgId}:${deliveryId}`;

    if (this.redis) {
      await this.redis.set(key, '1', 'PX', DEDUP_TTL_MS);
      return;
    }

    if (this.dedupMap.size >= MAX_DEDUP_ENTRIES) {
      const firstKey = this.dedupMap.keys().next().value;
      if (firstKey) this.dedupMap.delete(firstKey);
    }
    this.dedupMap.set(key, Date.now());
  }

  async deleteSecret(orgId: string): Promise<void> {
    const db = getDb();
    await db
      .update(organizations)
      .set({
        policyWebhookSecret: null,
        previousPolicyWebhookSecret: null,
        previousPolicySecretExpiresAt: null,
        policySecretConfiguredAt: null,
        policySignatureEnforcedAt: null,
        updatedAt: new Date(),
      })
      .where(eq(organizations.id, orgId));
  }

  async getWebhookStatus(orgId: string) {
    const db = getDb();
    const [org] = await db
      .select({
        policyWebhookSecret: organizations.policyWebhookSecret,
        policySecretConfiguredAt: organizations.policySecretConfiguredAt,
        policySignatureEnforcedAt: organizations.policySignatureEnforcedAt,
      })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);

    const hasSecret = !!org?.policyWebhookSecret;
    const signatureEnforced =
      hasSecret || !!org?.policySignatureEnforcedAt;
    const migrationMode = !hasSecret && !org?.policySignatureEnforcedAt;

    const lastDelivery = await this.getLastDelivery(orgId);
    const stats = await this.getDeliveryStats(orgId, 7);

    const apiUrl = process.env.NEXT_PUBLIC_API_URL ?? process.env.API_URL ?? 'https://api.tinyops.cc';

    return {
      webhookUrl: `${apiUrl}/api/webhooks/github/${orgId}`,
      hasSecret,
      secretConfiguredAt: org?.policySecretConfiguredAt?.toISOString() ?? null,
      lastDeliveryAt: lastDelivery?.receivedAt ?? null,
      stats: {
        total: stats.total,
        successful: stats.successful,
        failed: stats.failed,
      },
      signatureEnforced,
      migrationMode,
    };
  }
}

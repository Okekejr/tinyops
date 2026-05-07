import { Injectable, Inject } from '@nestjs/common';
import { createHmac, randomBytes, timingSafeEqual } from 'crypto';
import type IORedis from 'ioredis';
import { eq, sql, desc, and, gte, lt, inArray } from 'drizzle-orm';
import { getDb, organizations, policyWebhookDeliveries } from '@tinyops/db';
import type { EvaluationAttempt } from '@tinyops/shared';
import { encrypt, decrypt } from '../integrations/credential-encryption';
import { logger as rootLogger } from '../../common/logger';
import { appConfig } from '../../common/app-config';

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
  evalStatus?: string | null;
  evalMaxAttempts?: number | null;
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

  async logDelivery(delivery: DeliveryInput): Promise<{ id: string } | null> {
    try {
      const db = getDb();
      const [row] = await db.insert(policyWebhookDeliveries).values({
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
        evalStatus: delivery.evalStatus ?? null,
        evalMaxAttempts: delivery.evalMaxAttempts ?? null,
      }).returning({ id: policyWebhookDeliveries.id });
      return row ?? null;
    } catch (err) {
      log.warn({ err: String(err) }, 'Failed to log policy webhook delivery');
      return null;
    }
  }

  async updateDeliveryEvalStatus(
    deliveryId: string,
    fields: Partial<{
      evalStatus: string;
      evalAttempts: number;
      evalMaxAttempts: number;
      evalLastError: string | null;
      evalCompletedAt: Date;
      evalNextRetryAt: Date | null;
      commitStatusPosted: string | null;
    }>,
    attemptRecord?: EvaluationAttempt,
  ): Promise<void> {
    if (!deliveryId) return;
    try {
      const db = getDb();
      const updateData: Record<string, unknown> = { ...fields };
      if (attemptRecord) {
        updateData.evalRetryHistory = sql`
          COALESCE(${policyWebhookDeliveries.evalRetryHistory}, '[]'::jsonb) || ${JSON.stringify(attemptRecord)}::jsonb
        `;
      }
      await db.update(policyWebhookDeliveries)
        .set(updateData)
        .where(eq(policyWebhookDeliveries.id, deliveryId));
    } catch (err) {
      log.warn({ err, deliveryId }, 'Failed to update delivery eval status');
    }
  }

  async getAlertConfig(orgId: string): Promise<{
    failureThreshold: number;
    commitStatusOnFailure: boolean;
    escalationThreshold: number;
  }> {
    const db = getDb();
    const [row] = await db
      .select({ config: organizations.policyAlertConfig })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);
    return row?.config ?? { failureThreshold: 3, commitStatusOnFailure: true, escalationThreshold: 5 };
  }

  async updateAlertConfig(
    orgId: string,
    config: Partial<{
      failureThreshold: number;
      commitStatusOnFailure: boolean;
      escalationThreshold: number;
    }>,
  ): Promise<void> {
    const current = await this.getAlertConfig(orgId);
    const merged = {
      failureThreshold: Math.min(Math.max(Math.round(config.failureThreshold ?? current.failureThreshold), 1), 20),
      commitStatusOnFailure: typeof config.commitStatusOnFailure === 'boolean' ? config.commitStatusOnFailure : current.commitStatusOnFailure,
      escalationThreshold: Math.min(Math.max(Math.round(config.escalationThreshold ?? current.escalationThreshold), 1), 50),
    };
    const db = getDb();
    await db.update(organizations)
      .set({ policyAlertConfig: merged })
      .where(eq(organizations.id, orgId));
  }

  async getDeliveries(
    orgId: string,
    limit: number,
    offset: number,
    evalStatusFilter?: string,
  ) {
    const db = getDb();
    const capped = Math.min(limit, 100);
    const conditions = [eq(policyWebhookDeliveries.orgId, orgId)];
    if (evalStatusFilter) {
      conditions.push(eq(policyWebhookDeliveries.evalStatus, evalStatusFilter));
    }
    const where = and(...conditions);

    const rows = await db
      .select()
      .from(policyWebhookDeliveries)
      .where(where)
      .orderBy(desc(policyWebhookDeliveries.receivedAt))
      .limit(capped)
      .offset(offset);

    const [countRow] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(policyWebhookDeliveries)
      .where(where);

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

    const [evalStats] = await db
      .select({
        evalTotal: sql<number>`count(*) filter (where ${policyWebhookDeliveries.evalStatus} is not null)::int`,
        evalSucceeded: sql<number>`count(*) filter (where ${policyWebhookDeliveries.evalStatus} = 'evaluated')::int`,
        evalFailed: sql<number>`count(*) filter (where ${policyWebhookDeliveries.evalStatus} = 'evaluation_failed')::int`,
      })
      .from(policyWebhookDeliveries)
      .where(
        and(
          eq(policyWebhookDeliveries.orgId, orgId),
          gte(policyWebhookDeliveries.receivedAt, since),
        ),
      );

    const evalTotal = evalStats?.evalTotal ?? 0;
    const evalFailed = evalStats?.evalFailed ?? 0;
    const evalSuccessRate = evalTotal > 0 ? Math.round(((evalTotal - evalFailed) / evalTotal) * 100) : 100;

    return {
      total: stats?.total ?? 0,
      successful: stats?.successful ?? 0,
      failed: stats?.failed ?? 0,
      avgResponseMs: 0,
      dailyVolume,
      evalSuccessRate,
      evalFailedCount: evalFailed,
    };
  }

  async getEnforcementGaps(orgId: string) {
    const db = getDb();
    const gaps = await db
      .select({
        deliveryId: policyWebhookDeliveries.id,
        repo: policyWebhookDeliveries.repo,
        prNumber: policyWebhookDeliveries.prNumber,
        failedAt: policyWebhookDeliveries.evalCompletedAt,
        retryAttempts: policyWebhookDeliveries.evalAttempts,
        lastError: policyWebhookDeliveries.evalLastError,
        evalStatus: policyWebhookDeliveries.evalStatus,
      })
      .from(policyWebhookDeliveries)
      .where(
        and(
          eq(policyWebhookDeliveries.orgId, orgId),
          eq(policyWebhookDeliveries.evalStatus, 'evaluation_failed'),
        ),
      )
      .orderBy(desc(policyWebhookDeliveries.receivedAt))
      .limit(50);

    return { gaps };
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

    const apiUrl = appConfig.apiUrl;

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

  async deleteOlderThan(days: number): Promise<{ deleted: number; timedOut: boolean }> {
    const db = getDb();
    const threshold = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
    const BATCH_SIZE = 1000;
    const MAX_ITERATIONS = 1000;
    const TIMEOUT_MS = 240_000;
    const startTime = Date.now();
    let totalDeleted = 0;
    let iterations = 0;

    while (true) {
      if (Date.now() - startTime > TIMEOUT_MS || iterations >= MAX_ITERATIONS) {
        log.warn(
          { totalDeleted, iterations, elapsedMs: Date.now() - startTime, days },
          'deleteOlderThan stopping — timeout or iteration cap reached',
        );
        return { deleted: totalDeleted, timedOut: true };
      }

      const batch = await db
        .select({ id: policyWebhookDeliveries.id })
        .from(policyWebhookDeliveries)
        .where(lt(policyWebhookDeliveries.receivedAt, threshold))
        .limit(BATCH_SIZE);

      if (batch.length === 0) break;

      await db
        .delete(policyWebhookDeliveries)
        .where(inArray(policyWebhookDeliveries.id, batch.map((r) => r.id)));

      totalDeleted += batch.length;
      iterations++;

      if (batch.length < BATCH_SIZE) break;
    }

    return { deleted: totalDeleted, timedOut: false };
  }
}

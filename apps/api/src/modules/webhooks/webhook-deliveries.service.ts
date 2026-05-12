import { Injectable } from '@nestjs/common';
import { getDb, webhookDeliveries, rules } from '@tinyops/db';
import { eq, desc, lt, sql, and, gte } from 'drizzle-orm';
import type { WebhookDeliveryStatus, WebhookHealthStats } from '@tinyops/shared';

const MAX_DELIVERIES_LIMIT = 500;

export interface CreateDeliveryParams {
  ruleId: string;
  status: WebhookDeliveryStatus;
  statusCode: number;
  requestHeaders: Record<string, string> | null;
  requestBody: unknown;
  requestBodySize: number;
  sourceIp: string | null;
  requestId: string | null;
  rejectReason: string | null;
  executionId: string | null;
}

@Injectable()
export class WebhookDeliveriesService {
  async create(params: CreateDeliveryParams) {
    const db = getDb();
    const [delivery] = await db
      .insert(webhookDeliveries)
      .values({
        ruleId: params.ruleId,
        status: params.status,
        statusCode: params.statusCode,
        requestHeaders: params.requestHeaders,
        requestBody: params.requestBody,
        requestBodySize: params.requestBodySize,
        sourceIp: params.sourceIp,
        requestId: params.requestId,
        rejectReason: params.rejectReason,
        executionId: params.executionId,
      })
      .returning();
    return delivery;
  }

  async findByRuleId(
    ruleId: string,
    options: { limit?: number; offset?: number } = {},
  ) {
    const db = getDb();
    const limit = Math.min(options.limit ?? 50, MAX_DELIVERIES_LIMIT);
    const offset = options.offset ?? 0;

    return db
      .select()
      .from(webhookDeliveries)
      .where(eq(webhookDeliveries.ruleId, ruleId))
      .orderBy(desc(webhookDeliveries.receivedAt))
      .limit(limit)
      .offset(offset);
  }

  async getLastReceivedAt(ruleId: string): Promise<Date | null> {
    const db = getDb();
    const [row] = await db
      .select({ receivedAt: webhookDeliveries.receivedAt })
      .from(webhookDeliveries)
      .where(eq(webhookDeliveries.ruleId, ruleId))
      .orderBy(desc(webhookDeliveries.receivedAt))
      .limit(1);
    return row?.receivedAt ?? null;
  }

  async deleteOlderThan(days: number): Promise<number> {
    const db = getDb();
    const threshold = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
    const result = await db
      .delete(webhookDeliveries)
      .where(lt(webhookDeliveries.receivedAt, threshold));
    return (result as unknown as { rowCount: number }).rowCount ?? 0;
  }

  async countByRuleId(ruleId: string): Promise<number> {
    const db = getDb();
    const [row] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(webhookDeliveries)
      .where(eq(webhookDeliveries.ruleId, ruleId));
    return row?.count ?? 0;
  }

  async getHealthStats(orgId: string, period: '24h' | '7d' | '30d'): Promise<WebhookHealthStats> {
    const db = getDb();
    const periodMs = { '24h': 86_400_000, '7d': 604_800_000, '30d': 2_592_000_000 }[period];
    const since = new Date(Date.now() - periodMs);

    const [row] = await db
      .select({
        total: sql<number>`count(*)::int`,
        accepted: sql<number>`count(*) filter (where ${webhookDeliveries.status} = 'accepted')::int`,
        rateLimited: sql<number>`count(*) filter (where ${webhookDeliveries.status} = 'rate_limited')::int`,
        throttledDegraded: sql<number>`count(*) filter (where ${webhookDeliveries.status} = 'throttled_degraded')::int`,
      })
      .from(webhookDeliveries)
      .innerJoin(rules, eq(rules.id, webhookDeliveries.ruleId))
      .where(
        and(
          eq(rules.orgId, orgId),
          eq(rules.triggerType, 'webhook'),
          gte(webhookDeliveries.receivedAt, since),
        ),
      );

    return {
      total: row?.total ?? 0,
      accepted: row?.accepted ?? 0,
      rateLimited: row?.rateLimited ?? 0,
      throttledDegraded: row?.throttledDegraded ?? 0,
      avgIntakeLatencyMs: null,
      period,
    };
  }

  async linkExecution(deliveryId: string, executionId: string) {
    const db = getDb();
    await db
      .update(webhookDeliveries)
      .set({ executionId })
      .where(eq(webhookDeliveries.id, deliveryId));
  }
}

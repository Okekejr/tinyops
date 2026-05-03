import { Injectable } from '@nestjs/common';
import { getDb, webhookDeliveries } from '@tinyops/db';
import { eq, desc, lt, sql, inArray } from 'drizzle-orm';
import type { WebhookDeliveryStatus } from '@tinyops/shared';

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
    const limit = options.limit ?? 50;
    const offset = options.offset ?? 0;

    return db
      .select()
      .from(webhookDeliveries)
      .where(eq(webhookDeliveries.ruleId, ruleId))
      .orderBy(desc(webhookDeliveries.receivedAt))
      .limit(limit)
      .offset(offset);
  }

  async getLastReceivedAtBatch(ruleIds: string[]): Promise<Map<string, Date>> {
    if (ruleIds.length === 0) return new Map();
    const db = getDb();
    const rows = await db
      .selectDistinctOn([webhookDeliveries.ruleId], {
        ruleId: webhookDeliveries.ruleId,
        receivedAt: webhookDeliveries.receivedAt,
      })
      .from(webhookDeliveries)
      .where(inArray(webhookDeliveries.ruleId, ruleIds))
      .orderBy(webhookDeliveries.ruleId, desc(webhookDeliveries.receivedAt));

    return new Map(rows.map((r) => [r.ruleId, r.receivedAt]));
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

  async linkExecution(deliveryId: string, executionId: string) {
    const db = getDb();
    await db
      .update(webhookDeliveries)
      .set({ executionId })
      .where(eq(webhookDeliveries.id, deliveryId));
  }
}

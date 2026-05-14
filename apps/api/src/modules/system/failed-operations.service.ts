import { Injectable } from '@nestjs/common';
import { getDb, failedOperations } from '@tinyops/db';
import { eq, and, desc, sql, count, inArray } from 'drizzle-orm';
import { FAILED_OPERATION_STATUS } from '@tinyops/shared';
import { logger } from '../../common/logger';

@Injectable()
export class FailedOperationsService {
  async record(params: {
    orgId: string;
    category: string;
    operation: string;
    severity: 'critical' | 'warning' | 'info';
    title: string;
    detail?: string;
    context?: Record<string, unknown>;
    retryable?: 'yes' | 'no' | 'expired';
  }) {
    const db = getDb();
    try {
      await db.insert(failedOperations).values({
        orgId: params.orgId,
        category: params.category,
        operation: params.operation,
        severity: params.severity,
        title: params.title,
        detail: params.detail ?? null,
        context: params.context ?? null,
        retryable: params.retryable ?? 'yes',
      });
    } catch (err) {
      logger.error({ err, params }, 'Failed to record operation failure');
    }
  }

  async listByOrg(orgId: string, options: { status?: string; limit?: number } = {}) {
    const db = getDb();
    const conditions = [eq(failedOperations.orgId, orgId)];
    if (options.status) {
      conditions.push(eq(failedOperations.status, options.status));
    }
    return db
      .select()
      .from(failedOperations)
      .where(and(...conditions))
      .orderBy(desc(failedOperations.createdAt))
      .limit(options.limit ?? 50);
  }

  async getAggregated(orgId: string) {
    const db = getDb();
    const rows = await db
      .select({
        category: failedOperations.category,
        severity: failedOperations.severity,
        count: count(),
        latestAt: sql<string>`MAX(${failedOperations.createdAt})`,
      })
      .from(failedOperations)
      .where(and(
        eq(failedOperations.orgId, orgId),
        eq(failedOperations.status, FAILED_OPERATION_STATUS.OPEN),
      ))
      .groupBy(failedOperations.category, failedOperations.severity)
      .limit(20);
    return rows;
  }

  async resolve(id: string, orgId: string, resolvedBy: 'retry' | 'dismiss') {
    const db = getDb();
    const [updated] = await db
      .update(failedOperations)
      .set({
        status: resolvedBy === 'dismiss' ? FAILED_OPERATION_STATUS.DISMISSED : FAILED_OPERATION_STATUS.RESOLVED,
        resolvedAt: new Date(),
        resolvedBy,
      })
      .where(and(
        eq(failedOperations.id, id),
        eq(failedOperations.orgId, orgId),
        eq(failedOperations.status, FAILED_OPERATION_STATUS.OPEN),
      ))
      .returning();
    return updated ?? null;
  }

  async markRetried(id: string, orgId: string) {
    const db = getDb();
    await db
      .update(failedOperations)
      .set({
        retryCount: sql`${failedOperations.retryCount} + 1`,
        lastRetryAt: new Date(),
      })
      .where(and(
        eq(failedOperations.id, id),
        eq(failedOperations.orgId, orgId),
      ));
  }

  async markExpired(id: string, orgId: string) {
    const db = getDb();
    await db
      .update(failedOperations)
      .set({ retryable: 'expired' })
      .where(and(
        eq(failedOperations.id, id),
        eq(failedOperations.orgId, orgId),
      ));
  }

  async countOpen(orgId: string): Promise<number> {
    const db = getDb();
    const [result] = await db
      .select({ total: count() })
      .from(failedOperations)
      .where(and(
        eq(failedOperations.orgId, orgId),
        eq(failedOperations.status, FAILED_OPERATION_STATUS.OPEN),
      ));
    return result?.total ?? 0;
  }

  async getRecentResolved(orgId: string, limit = 10) {
    const db = getDb();
    return db
      .select()
      .from(failedOperations)
      .where(and(
        eq(failedOperations.orgId, orgId),
        inArray(failedOperations.status, [FAILED_OPERATION_STATUS.RESOLVED, FAILED_OPERATION_STATUS.DISMISSED]),
        sql`${failedOperations.resolvedAt} > NOW() - INTERVAL '24 hours'`,
      ))
      .orderBy(desc(failedOperations.resolvedAt))
      .limit(limit);
  }
}

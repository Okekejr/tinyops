import { Injectable } from '@nestjs/common';
import { getDb, executions, rules } from '@tinyops/db';
import { eq, and, isNull, lt, desc, sql, inArray, gte } from 'drizzle-orm';
import { EXECUTION_STATUS, EXECUTION_MODES } from '@tinyops/shared';
import type { ExecutionStatus } from '@tinyops/shared';

export interface CreateExecutionParams {
  orgId: string;
  ruleId: string;
  triggerData?: unknown;
  idempotencyKey?: string;
  mode?: string;
}

export interface CompleteExecutionData {
  conditionResult?: boolean;
  conditionData?: unknown;
  actionResult?: unknown;
  error?: string;
}

@Injectable()
export class ExecutionsService {
  async create(params: CreateExecutionParams) {
    const db = getDb();
    const [execution] = await db
      .insert(executions)
      .values({
        orgId: params.orgId,
        ruleId: params.ruleId,
        status: EXECUTION_STATUS.RUNNING,
        mode: params.mode ?? EXECUTION_MODES.LIVE,
        triggerData: params.triggerData,
        idempotencyKey: params.idempotencyKey,
      })
      .returning();
    return execution;
  }

  async complete(id: string, status: ExecutionStatus, data: CompleteExecutionData = {}) {
    const db = getDb();
    await db
      .update(executions)
      .set({
        status,
        conditionResult: data.conditionResult,
        conditionData: data.conditionData,
        actionResult: data.actionResult,
        error: data.error,
        durationMs: sql<number>`CASE WHEN ${executions.startedAt} IS NOT NULL
          THEN EXTRACT(EPOCH FROM (NOW() - ${executions.startedAt})) * 1000
          ELSE NULL END`,
        completedAt: sql`NOW()`,
      })
      .where(and(eq(executions.id, id), isNull(executions.completedAt)));
  }

  async countToday(orgId: string): Promise<number> {
    const db = getDb();
    const [{ count }] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(executions)
      .where(and(
        eq(executions.orgId, orgId),
        gte(executions.startedAt, sql`date_trunc('day', now())`),
      ));
    return count;
  }

  async findById(id: string) {
    const db = getDb();
    const [execution] = await db.select().from(executions).where(eq(executions.id, id)).limit(1);
    return execution ?? null;
  }

  private static readonly IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;

  async findByIdempotencyKey(key: string) {
    const db = getDb();
    const ttlCutoff = new Date(Date.now() - ExecutionsService.IDEMPOTENCY_TTL_MS);
    const [execution] = await db
      .select()
      .from(executions)
      .where(
        and(
          eq(executions.idempotencyKey, key),
          gte(executions.startedAt, ttlCutoff),
        ),
      )
      .limit(1);
    return execution ?? null;
  }

  async findByOrgId(
    orgId: string,
    options: { ruleId?: string; status?: string; mode?: string; repo?: string; page?: number; pageSize?: number } = {},
  ) {
    const db = getDb();
    const page = options.page ?? 1;
    const pageSize = options.pageSize ?? 20;
    const offset = (page - 1) * pageSize;

    const conditions = [eq(executions.orgId, orgId)];

    if (options.repo && !options.ruleId) {
      const ruleIds = await this.findRuleIdsByRepo(orgId, options.repo);
      if (ruleIds.length === 0) {
        return { data: [], total: 0, page, pageSize, totalPages: 0 };
      }
      conditions.push(inArray(executions.ruleId, ruleIds));
    }

    if (options.ruleId) conditions.push(eq(executions.ruleId, options.ruleId));
    if (options.status) conditions.push(eq(executions.status, options.status));
    if (options.mode) conditions.push(eq(executions.mode, options.mode));

    const where = conditions.length === 1 ? conditions[0] : and(...conditions)!;

    const data = await db
      .select()
      .from(executions)
      .where(where)
      .orderBy(desc(executions.startedAt))
      .limit(pageSize)
      .offset(offset);

    const [{ count }] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(executions)
      .where(where);

    return {
      data,
      total: count,
      page,
      pageSize,
      totalPages: Math.ceil(count / pageSize),
    };
  }

  async getShadowStats(ruleId: string) {
    const db = getDb();
    const [stats] = await db
      .select({
        total: sql<number>`count(*)::int`,
        failed: sql<number>`count(*) FILTER (WHERE ${executions.status} IN ('failure', 'timeout'))::int`,
        lastRun: sql<string>`max(${executions.startedAt})`,
      })
      .from(executions)
      .where(and(eq(executions.ruleId, ruleId), eq(executions.mode, EXECUTION_MODES.SHADOW)));

    return {
      total: stats?.total ?? 0,
      failed: stats?.failed ?? 0,
      lastRun: stats?.lastRun ?? null,
    };
  }

  async markStaleAsTimeout(threshold: Date): Promise<number> {
    const db = getDb();
    const result = await db
      .update(executions)
      .set({
        status: EXECUTION_STATUS.TIMEOUT,
        completedAt: new Date(),
        error: 'Worker crashed or timed out',
      })
      .where(
        and(
          eq(executions.status, EXECUTION_STATUS.RUNNING),
          lt(executions.startedAt, threshold),
          isNull(executions.completedAt),
        ),
      );
    return (result as unknown as { rowCount: number }).rowCount ?? 0;
  }

  private async findRuleIdsByRepo(orgId: string, repo: string): Promise<string[]> {
    const db = getDb();
    const matched = await db
      .select({ id: rules.id })
      .from(rules)
      .where(
        and(
          eq(rules.orgId, orgId),
          sql`(${rules.conditionConfig}->>'repo' = ${repo} OR ${rules.actionConfig}->>'repo' = ${repo})`,
        ),
      );
    return matched.map((r) => r.id);
  }

  async findByRule(ruleId: string, orgId: string, limit: number = 30, before?: string) {
    const cappedLimit = Math.min(limit, 100);
    const db = getDb();
    const conditions = [eq(executions.ruleId, ruleId), eq(executions.orgId, orgId)];
    if (before) {
      conditions.push(lt(executions.startedAt, new Date(before)));
    }
    return db
      .select({
        id: executions.id,
        status: executions.status,
        mode: executions.mode,
        conditionResult: executions.conditionResult,
        conditionData: executions.conditionData,
        actionResult: executions.actionResult,
        error: executions.error,
        durationMs: executions.durationMs,
        startedAt: executions.startedAt,
        completedAt: executions.completedAt,
      })
      .from(executions)
      .where(and(...conditions))
      .orderBy(desc(executions.startedAt))
      .limit(cappedLimit);
  }

  async getLastSuccessfulByRuleIds(ruleIds: string[]): Promise<Map<string, Date>> {
    if (ruleIds.length === 0) return new Map();
    const db = getDb();
    const result = await db.execute(sql`
      SELECT DISTINCT ON (rule_id) rule_id, started_at
      FROM executions
      WHERE rule_id = ANY(${ruleIds}) AND status = 'success'
      ORDER BY rule_id, started_at DESC
    `);
    const rows = (result as unknown as { rows: Array<{ rule_id: string; started_at: string }> }).rows;
    const map = new Map<string, Date>();
    for (const row of rows) {
      map.set(row.rule_id, new Date(row.started_at));
    }
    return map;
  }

  async getReliabilityStats(orgId: string, days: number) {
    const db = getDb();
    const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
    const [stats] = await db
      .select({
        totalCount: sql<number>`count(*)`,
        successCount: sql<number>`count(*) filter (where ${executions.status} = 'success')`,
      })
      .from(executions)
      .where(
        and(
          eq(executions.orgId, orgId),
          gte(executions.startedAt, cutoff),
        ),
      );
    return { totalCount: Number(stats.totalCount), successCount: Number(stats.successCount) };
  }

  private async getStartedAt(id: string): Promise<Date | null> {
    const db = getDb();
    const [row] = await db
      .select({ startedAt: executions.startedAt })
      .from(executions)
      .where(eq(executions.id, id))
      .limit(1);
    return row?.startedAt ?? null;
  }
}

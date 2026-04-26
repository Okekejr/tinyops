import { Injectable } from '@nestjs/common';
import { getDb, executions } from '@tinyops/db';
import { eq, and, gte, lt, sql } from 'drizzle-orm';
import type { DashboardAnalytics, ExecutionOverview, TrendPoint } from '@tinyops/shared';
import { BillingService } from '../billing/billing.service';

const MINUTES_SAVED_PER_EXECUTION = 5;

interface PeriodStats {
  total: number;
  successCount: number;
  avgDurationMs: number;
}

@Injectable()
export class AnalyticsService {
  constructor(private readonly billingService: BillingService) {}

  async getDashboard(orgId: string, period: '7d' | '30d'): Promise<DashboardAnalytics> {
    const days = period === '7d' ? 7 : 30;
    const now = new Date();
    const periodStart = new Date(now.getTime() - days * 86_400_000);
    const previousStart = new Date(now.getTime() - days * 2 * 86_400_000);

    const currentStats = await this.getOverviewStats(orgId, periodStart);
    const previousStats = await this.getOverviewStats(orgId, previousStart, periodStart);
    const trend = await this.getTrend(orgId, periodStart);
    const usage = await this.billingService.getUsage(orgId);

    const overview: ExecutionOverview = {
      totalExecutions: currentStats.total,
      previousTotal: previousStats.total,
      successRate: currentStats.total > 0
        ? Math.round((currentStats.successCount / currentStats.total) * 10000) / 100
        : 0,
      previousSuccessRate: previousStats.total > 0
        ? Math.round((previousStats.successCount / previousStats.total) * 10000) / 100
        : 0,
      avgDurationMs: currentStats.avgDurationMs,
      previousAvgDurationMs: previousStats.avgDurationMs,
      estimatedTimeSavedMin: currentStats.successCount * MINUTES_SAVED_PER_EXECUTION,
      previousTimeSavedMin: previousStats.successCount * MINUTES_SAVED_PER_EXECUTION,
    };

    return {
      period,
      overview,
      trend,
      usage: {
        plan: usage.plan,
        rules: usage.rules,
        executionsToday: usage.executionsPerDay,
        integrations: usage.integrations,
      },
    };
  }

  private async getOverviewStats(orgId: string, from: Date, to?: Date): Promise<PeriodStats> {
    const db = getDb();
    const fromStr = from.toISOString();

    const conditions = [
      eq(executions.orgId, orgId),
      gte(executions.startedAt, sql`${fromStr}::timestamptz`),
    ];
    if (to) {
      const toStr = to.toISOString();
      conditions.push(lt(executions.startedAt, sql`${toStr}::timestamptz`));
    }

    const [row] = await db
      .select({
        total: sql<number>`count(*)::int`,
        successCount: sql<number>`count(*) filter (where ${executions.status} = 'success')::int`,
        avgDurationMs: sql<number>`coalesce(avg(${executions.durationMs}), 0)::int`,
      })
      .from(executions)
      .where(and(...conditions));

    return {
      total: row?.total ?? 0,
      successCount: row?.successCount ?? 0,
      avgDurationMs: row?.avgDurationMs ?? 0,
    };
  }

  private async getTrend(orgId: string, from: Date): Promise<TrendPoint[]> {
    const db = getDb();
    const fromStr = from.toISOString();

    const rows = await db
      .select({
        date: sql<string>`date_trunc('day', ${executions.startedAt})::date::text`,
        total: sql<number>`count(*)::int`,
        success: sql<number>`count(*) filter (where ${executions.status} = 'success')::int`,
        failure: sql<number>`count(*) filter (where ${executions.status} = 'failure')::int`,
      })
      .from(executions)
      .where(and(
        eq(executions.orgId, orgId),
        gte(executions.startedAt, sql`${fromStr}::timestamptz`),
      ))
      .groupBy(sql`1`)
      .orderBy(sql`1`);

    return rows.map((r) => ({
      date: r.date,
      total: r.total,
      success: r.success,
      failure: r.failure,
    }));
  }
}

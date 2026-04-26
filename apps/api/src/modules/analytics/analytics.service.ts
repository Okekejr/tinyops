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

    const [currentStats, previousStats, trend, usage] = await Promise.all([
      this.getOverviewStats(orgId, periodStart),
      this.getOverviewStats(orgId, previousStart, periodStart),
      this.getTrend(orgId, periodStart),
      this.billingService.getUsage(orgId),
    ]);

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

    const fromIso = from.toISOString();
    const toIso = to?.toISOString();

    const result = toIso
      ? await db.execute(sql`
          SELECT
            count(*)::int AS total,
            count(*) filter (where status = 'success')::int AS success_count,
            coalesce(avg(duration_ms), 0)::int AS avg_duration_ms
          FROM executions
          WHERE org_id = ${orgId}
            AND started_at >= ${fromIso}::timestamptz
            AND started_at < ${toIso}::timestamptz
        `)
      : await db.execute(sql`
          SELECT
            count(*)::int AS total,
            count(*) filter (where status = 'success')::int AS success_count,
            coalesce(avg(duration_ms), 0)::int AS avg_duration_ms
          FROM executions
          WHERE org_id = ${orgId}
            AND started_at >= ${fromIso}::timestamptz
        `);

    const row = (result as unknown as Array<{ total: number; success_count: number; avg_duration_ms: number }>)[0];

    return {
      total: row?.total ?? 0,
      successCount: row?.success_count ?? 0,
      avgDurationMs: row?.avg_duration_ms ?? 0,
    };
  }

  private async getTrend(orgId: string, from: Date): Promise<TrendPoint[]> {
    const db = getDb();
    const fromIso = from.toISOString();

    const rows = await db.execute(sql`
      SELECT
        date_trunc('day', started_at)::date::text AS date,
        count(*)::int AS total,
        count(*) filter (where status = 'success')::int AS success,
        count(*) filter (where status = 'failure')::int AS failure
      FROM executions
      WHERE org_id = ${orgId}
        AND started_at >= ${fromIso}::timestamptz
      GROUP BY 1
      ORDER BY 1
    `);

    return (rows as unknown as Array<{ date: string; total: number; success: number; failure: number }>).map((r) => ({
      date: r.date,
      total: r.total,
      success: r.success,
      failure: r.failure,
    }));
  }
}

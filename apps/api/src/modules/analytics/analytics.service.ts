import { Injectable } from '@nestjs/common';
import { getDb } from '@tinyops/db';
import { sql } from 'drizzle-orm';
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

    const usage = await this.billingService.getUsage(orgId);

    let currentStats: PeriodStats;
    let previousStats: PeriodStats;
    let trend: TrendPoint[];
    try {
      currentStats = await this.getOverviewStats(orgId, days, 0);
      previousStats = await this.getOverviewStats(orgId, days, days);
      trend = await this.getTrend(orgId, days);
    } catch (err) {
      console.error('Analytics query failed, returning zeros:', (err as Error).message);
      currentStats = { total: 0, successCount: 0, avgDurationMs: 0 };
      previousStats = { total: 0, successCount: 0, avgDurationMs: 0 };
      trend = [];
    }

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

  private async getOverviewStats(orgId: string, windowDays: number, offsetDays: number): Promise<PeriodStats> {
    const db = getDb();
    const totalDays = windowDays + offsetDays;

    const result = offsetDays > 0
      ? await db.execute(sql`
          SELECT count(*)::int AS total,
                 count(*) filter (where status = 'success')::int AS success_count,
                 coalesce(avg(duration_ms), 0)::int AS avg_duration_ms
          FROM executions
          WHERE org_id = ${orgId}
            AND started_at >= now() - cast(${totalDays + ' days'} as interval)
            AND started_at < now() - cast(${offsetDays + ' days'} as interval)
        `)
      : await db.execute(sql`
          SELECT count(*)::int AS total,
                 count(*) filter (where status = 'success')::int AS success_count,
                 coalesce(avg(duration_ms), 0)::int AS avg_duration_ms
          FROM executions
          WHERE org_id = ${orgId}
            AND started_at >= now() - cast(${windowDays + ' days'} as interval)
        `);

    const row = (result as unknown as Array<{ total: number; success_count: number; avg_duration_ms: number }>)[0];

    return {
      total: row?.total ?? 0,
      successCount: row?.success_count ?? 0,
      avgDurationMs: row?.avg_duration_ms ?? 0,
    };
  }

  private async getTrend(orgId: string, days: number): Promise<TrendPoint[]> {
    const db = getDb();

    const rows = await db.execute(sql`
      SELECT date_trunc('day', started_at)::date::text AS date,
             count(*)::int AS total,
             count(*) filter (where status = 'success')::int AS success,
             count(*) filter (where status = 'failure')::int AS failure
      FROM executions
      WHERE org_id = ${orgId}
        AND started_at >= now() - cast(${days + ' days'} as interval)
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

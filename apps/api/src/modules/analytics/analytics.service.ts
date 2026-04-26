import { Injectable } from '@nestjs/common';
import { getRawClient } from '@tinyops/db';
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

    const currentStats = await this.getOverviewStats(orgId, days, 0);
    const previousStats = await this.getOverviewStats(orgId, days, days);
    const trend = await this.getTrend(orgId, days);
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

  private async getOverviewStats(orgId: string, windowDays: number, offsetDays: number): Promise<PeriodStats> {
    const pg = getRawClient();

    const query = offsetDays > 0
      ? `SELECT count(*)::int AS total,
                count(*) filter (where status = 'success')::int AS success_count,
                coalesce(avg(duration_ms), 0)::int AS avg_duration_ms
         FROM executions
         WHERE org_id = $1
           AND started_at >= now() - make_interval(days => $2)
           AND started_at < now() - make_interval(days => $3)`
      : `SELECT count(*)::int AS total,
                count(*) filter (where status = 'success')::int AS success_count,
                coalesce(avg(duration_ms), 0)::int AS avg_duration_ms
         FROM executions
         WHERE org_id = $1
           AND started_at >= now() - make_interval(days => $2)`;

    const params = offsetDays > 0
      ? [orgId, String(windowDays + offsetDays), String(offsetDays)]
      : [orgId, String(windowDays)];

    const rows = await pg.unsafe(query, params);
    const row = rows[0];

    return {
      total: row?.total ?? 0,
      successCount: row?.success_count ?? 0,
      avgDurationMs: row?.avg_duration_ms ?? 0,
    };
  }

  private async getTrend(orgId: string, days: number): Promise<TrendPoint[]> {
    const pg = getRawClient();

    const rows = await pg.unsafe(
      `SELECT date_trunc('day', started_at)::date::text AS date,
              count(*)::int AS total,
              count(*) filter (where status = 'success')::int AS success,
              count(*) filter (where status = 'failure')::int AS failure
       FROM executions
       WHERE org_id = $1
         AND started_at >= now() - make_interval(days => $2)
       GROUP BY 1
       ORDER BY 1`,
      [orgId, String(days)],
    );

    return rows.map((r: Record<string, unknown>) => ({
      date: r.date as string,
      total: r.total as number,
      success: r.success as number,
      failure: r.failure as number,
    }));
  }
}

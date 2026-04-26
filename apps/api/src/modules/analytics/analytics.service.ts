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

    let currentStats: PeriodStats;
    let previousStats: PeriodStats;
    let trend: TrendPoint[];
    let usage: Awaited<ReturnType<BillingService['getUsage']>>;

    try { currentStats = await this.getOverviewStats(orgId, days, 0); }
    catch (err) { console.error('analytics: getOverviewStats current failed:', err); throw err; }

    try { previousStats = await this.getOverviewStats(orgId, days, days); }
    catch (err) { console.error('analytics: getOverviewStats previous failed:', err); throw err; }

    try { trend = await this.getTrend(orgId, days); }
    catch (err) { console.error('analytics: getTrend failed:', err); throw err; }

    try { usage = await this.billingService.getUsage(orgId); }
    catch (err) { console.error('analytics: getUsage failed:', err); throw err; }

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

    const rows = offsetDays > 0
      ? await pg`
          SELECT
            count(*)::int AS total,
            count(*) filter (where status = 'success')::int AS success_count,
            coalesce(avg(duration_ms), 0)::int AS avg_duration_ms
          FROM executions
          WHERE org_id = ${orgId}
            AND started_at >= now() - make_interval(days => ${windowDays + offsetDays})
            AND started_at < now() - make_interval(days => ${offsetDays})
        `
      : await pg`
          SELECT
            count(*)::int AS total,
            count(*) filter (where status = 'success')::int AS success_count,
            coalesce(avg(duration_ms), 0)::int AS avg_duration_ms
          FROM executions
          WHERE org_id = ${orgId}
            AND started_at >= now() - make_interval(days => ${windowDays})
        `;

    const row = rows[0];

    return {
      total: row?.total ?? 0,
      successCount: row?.success_count ?? 0,
      avgDurationMs: row?.avg_duration_ms ?? 0,
    };
  }

  private async getTrend(orgId: string, days: number): Promise<TrendPoint[]> {
    const pg = getRawClient();

    const rows = await pg`
      SELECT
        date_trunc('day', started_at)::date::text AS date,
        count(*)::int AS total,
        count(*) filter (where status = 'success')::int AS success,
        count(*) filter (where status = 'failure')::int AS failure
      FROM executions
      WHERE org_id = ${orgId}
        AND started_at >= now() - make_interval(days => ${days})
      GROUP BY 1
      ORDER BY 1
    `;

    return rows.map((r) => ({
      date: r.date as string,
      total: r.total as number,
      success: r.success as number,
      failure: r.failure as number,
    }));
  }
}

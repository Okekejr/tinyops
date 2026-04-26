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

    let currentStats: PeriodStats = { total: 0, successCount: 0, avgDurationMs: 0 };
    let previousStats: PeriodStats = { total: 0, successCount: 0, avgDurationMs: 0 };
    let trend: TrendPoint[] = [];

    try { currentStats = await this.getOverviewStats(orgId, days, 0); }
    catch (e) { console.error('analytics: current stats failed', e); }

    try { previousStats = await this.getOverviewStats(orgId, days, days); }
    catch (e) { console.error('analytics: previous stats failed', e); }

    try { trend = await this.getTrend(orgId, days); }
    catch (e) { console.error('analytics: trend failed', e); }

    let usage;
    try { usage = await this.billingService.getUsage(orgId); }
    catch (e) { console.error('analytics: getUsage failed', e); usage = { plan: 'free' as const, rules: { used: 0, limit: 5 }, executionsPerDay: { used: 0, limit: 100 }, integrations: { used: 0, limit: 2 } }; }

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
      ? await db.execute(sql.raw(
          `SELECT count(*)::int AS total,
                 count(*) filter (where status = 'success')::int AS success_count,
                 coalesce(avg(duration_ms), 0)::int AS avg_duration_ms
          FROM executions
          WHERE org_id = '${orgId}'
            AND started_at >= now() - interval '${totalDays} days'
            AND started_at < now() - interval '${offsetDays} days'`
        ))
      : await db.execute(sql.raw(
          `SELECT count(*)::int AS total,
                 count(*) filter (where status = 'success')::int AS success_count,
                 coalesce(avg(duration_ms), 0)::int AS avg_duration_ms
          FROM executions
          WHERE org_id = '${orgId}'
            AND started_at >= now() - interval '${windowDays} days'`
        ));

    const row = (result as unknown as Array<{ total: number; success_count: number; avg_duration_ms: number }>)[0];

    return {
      total: row?.total ?? 0,
      successCount: row?.success_count ?? 0,
      avgDurationMs: row?.avg_duration_ms ?? 0,
    };
  }

  private async getTrend(orgId: string, days: number): Promise<TrendPoint[]> {
    const db = getDb();

    const rows = await db.execute(sql.raw(
      `SELECT date_trunc('day', started_at)::date::text AS date,
             count(*)::int AS total,
             count(*) filter (where status = 'success')::int AS success,
             count(*) filter (where status = 'failure')::int AS failure
      FROM executions
      WHERE org_id = '${orgId}'
        AND started_at >= now() - interval '${days} days'
      GROUP BY 1
      ORDER BY 1`
    ));

    return (rows as unknown as Array<{ date: string; total: number; success: number; failure: number }>).map((r) => ({
      date: r.date,
      total: r.total,
      success: r.success,
      failure: r.failure,
    }));
  }
}

import { Injectable } from '@nestjs/common';
import { getDb, executions } from '@tinyops/db';
import { eq, sql } from 'drizzle-orm';
import type { DashboardAnalytics, TrendPoint } from '@tinyops/shared';
import { BillingService } from '../billing/billing.service';

@Injectable()
export class AnalyticsService {
  constructor(private readonly billingService: BillingService) {}

  async getDashboard(orgId: string, period: '7d' | '30d'): Promise<DashboardAnalytics> {
    const db = getDb();

    const [row] = await db
      .select({ total: sql<number>`count(*)::int` })
      .from(executions)
      .where(eq(executions.orgId, orgId));

    const total = row?.total ?? 0;

    const usage = await this.billingService.getUsage(orgId);

    return {
      period,
      overview: {
        totalExecutions: total,
        previousTotal: 0,
        successRate: 0,
        previousSuccessRate: 0,
        avgDurationMs: 0,
        previousAvgDurationMs: 0,
        estimatedTimeSavedMin: 0,
        previousTimeSavedMin: 0,
      },
      trend: [],
      usage: {
        plan: usage.plan,
        rules: usage.rules,
        executionsToday: usage.executionsPerDay,
        integrations: usage.integrations,
      },
    };
  }
}

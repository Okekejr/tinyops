import { Injectable } from '@nestjs/common';
import { getDb, executions, rules } from '@tinyops/db';
import { eq, and, gte, lt, sql, desc, isNotNull } from 'drizzle-orm';
import type { DashboardAnalytics, ExecutionOverview, TrendPoint } from '@tinyops/shared';
import { PACK_REGISTRY, type PackCategory } from '@tinyops/shared';
import { BillingService } from '../billing/billing.service';
import { IntegrationsService } from '../integrations/integrations.service';

const MINUTES_SAVED_PER_EXECUTION = 5;

export interface DashboardSummary {
  protectionScore: number;
  zones: {
    category: PackCategory;
    label: string;
    packId: string;
    activated: boolean;
    ruleCount: number;
    healthStatus: 'healthy' | 'attention' | 'critical' | 'inactive';
    lastActivity: string | null;
    recentEvent: string | null;
  }[];
  activePacks: number;
  totalPacks: number;
  suggestedPacks: {
    packId: string;
    reason: string;
  }[];
}

interface PeriodStats {
  total: number;
  successCount: number;
  avgDurationMs: number;
}

@Injectable()
export class AnalyticsService {
  constructor(
    private readonly billingService: BillingService,
    private readonly integrationsService: IntegrationsService,
  ) {}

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

  async getDashboardSummary(orgId: string): Promise<DashboardSummary> {
    const db = getDb();

    const allPackRules = await db
      .select()
      .from(rules)
      .where(and(eq(rules.orgId, orgId), isNotNull(rules.packId)));

    const rulesByPack = new Map<string, typeof allPackRules>();
    for (const rule of allPackRules) {
      if (!rule.packId) continue;
      const existing = rulesByPack.get(rule.packId) ?? [];
      existing.push(rule);
      rulesByPack.set(rule.packId, existing);
    }

    const connectedIntegrations = await this.getConnectedProviders(orgId);
    const packs = Object.values(PACK_REGISTRY);
    const totalPacks = packs.length;
    let activePacks = 0;

    const now24hAgo = new Date(Date.now() - 86_400_000).toISOString();

    const zones = await Promise.all(
      packs.map(async (pack) => {
        const packRules = rulesByPack.get(pack.id) ?? [];
        const activated = packRules.length > 0;
        if (activated) activePacks++;

        let healthStatus: DashboardSummary['zones'][0]['healthStatus'] = 'inactive';
        let lastActivity: string | null = null;
        let recentEvent: string | null = null;

        if (activated) {
          const ruleIds = packRules.map((r) => r.id);
          const disabledCount = packRules.filter((r) => !r.enabled).length;
          const recentFailures = await db
            .select({ count: sql<number>`count(*)::int` })
            .from(executions)
            .where(
              and(
                eq(executions.orgId, orgId),
                eq(executions.status, 'failure'),
                gte(executions.startedAt, sql`${now24hAgo}::timestamptz`),
              ),
            );

          const failCount = recentFailures[0]?.count ?? 0;

          if (disabledCount > 0 || failCount >= 3) {
            healthStatus = 'attention';
          } else if (failCount >= 10) {
            healthStatus = 'critical';
          } else {
            healthStatus = 'healthy';
          }

          const lastExecution = await db
            .select({
              startedAt: executions.startedAt,
              status: executions.status,
              ruleId: executions.ruleId,
            })
            .from(executions)
            .where(eq(executions.orgId, orgId))
            .orderBy(desc(executions.startedAt))
            .limit(1);

          if (lastExecution.length > 0) {
            lastActivity = lastExecution[0].startedAt?.toISOString() ?? null;
            const matchingRule = packRules.find(
              (r) => r.id === lastExecution[0].ruleId,
            );
            if (matchingRule) {
              recentEvent = `${matchingRule.name}: ${lastExecution[0].status}`;
            }
          }
        }

        return {
          category: pack.category,
          label: pack.name,
          packId: pack.id,
          activated,
          ruleCount: packRules.length,
          healthStatus,
          lastActivity,
          recentEvent,
        };
      }),
    );

    const baseScore =
      totalPacks > 0
        ? Math.round((activePacks / totalPacks) * 100)
        : 0;
    const protectionScore = Math.max(0, Math.min(100, baseScore));

    const suggestedPacks: DashboardSummary['suggestedPacks'] = [];
    for (const pack of packs) {
      if (rulesByPack.has(pack.id)) continue;
      const hasRequired = pack.requiredIntegrations.every((i) =>
        connectedIntegrations.has(i),
      );
      if (!hasRequired) continue;

      let reason: string;
      switch (pack.id) {
        case 'pr-health':
          reason = 'You have GitHub connected — protect your PRs in one click';
          break;
        case 'cost-guard':
          reason =
            'You have Vercel connected — set a budget alert before surprises hit';
          break;
        case 'deploy-safety':
          reason = 'Get notified in Slack when code ships to main';
          break;
        default:
          reason = `Enable ${pack.name} to extend your protection`;
      }
      suggestedPacks.push({ packId: pack.id, reason });
    }

    return {
      protectionScore,
      zones,
      activePacks,
      totalPacks,
      suggestedPacks,
    };
  }

  private async getConnectedProviders(orgId: string): Promise<Set<string>> {
    const integrations = await this.integrationsService.listByOrg(orgId);
    return new Set(
      integrations
        .filter((i) => i.status === 'active')
        .map((i) => i.provider),
    );
  }
}

import { Injectable } from '@nestjs/common';
import { getDb, executions, rules, policies, policyWebhookDeliveries } from '@tinyops/db';
import { eq, and, gte, lt, sql, desc, isNotNull, inArray } from 'drizzle-orm';
import type { AnalyticsPeriod, DashboardAnalytics, DashboardSummary, ExecutionOverview, HeartbeatResponse, PackAnalytics, TrendPoint, ZoneTrend } from '@tinyops/shared';
import { PACK_REGISTRY, type PackCategory } from '@tinyops/shared';
import { calculateProtectionScore } from './protection-score';
import { BillingService } from '../billing/billing.service';
import { IntegrationsService } from '../integrations/integrations.service';
import { withQueryTimeout } from '../../common/db-utils';
import { logger } from '../../common/logger';

const MINUTES_SAVED_PER_EXECUTION = 5;
const RULE_BATCH_SIZE = 200;
const POLICY_LIMIT = 200;
const REPO_RULES_LIMIT = 1000;
const ANALYTICS_TIMEOUT_MS = 15_000;

async function queryInBatches<T>(
  ruleIds: string[],
  queryFn: (batchIds: string[]) => Promise<T[]>,
): Promise<T[]> {
  if (ruleIds.length === 0) return [];
  if (ruleIds.length <= RULE_BATCH_SIZE) return queryFn(ruleIds);

  const results: T[] = [];
  for (let i = 0; i < ruleIds.length; i += RULE_BATCH_SIZE) {
    const batch = ruleIds.slice(i, i + RULE_BATCH_SIZE);
    const batchResults = await queryFn(batch);
    results.push(...batchResults);
  }
  return results;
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

  async getDashboard(orgId: string, period: AnalyticsPeriod, repo?: string): Promise<DashboardAnalytics> {
    const days = period === '24h' ? 1 : period === '7d' ? 7 : 30;
    const now = new Date();
    const periodStart = new Date(now.getTime() - days * 86_400_000);
    const previousStart = new Date(now.getTime() - days * 2 * 86_400_000);

    const repoRuleIds = repo ? await this.findRuleIdsByRepo(orgId, repo) : undefined;

    if (repoRuleIds && repoRuleIds.length === 0) {
      const usage = await this.billingService.getUsage(orgId);
      return {
        period,
        overview: { totalExecutions: 0, previousTotal: 0, successRate: 0, previousSuccessRate: 0, avgDurationMs: 0, previousAvgDurationMs: 0, estimatedTimeSavedMin: 0, previousTimeSavedMin: 0 },
        trend: [],
        usage: { plan: usage.plan, rules: usage.rules, executionsToday: usage.executionsPerDay, integrations: usage.integrations },
      };
    }

    const granularity = period === '24h' ? 'hour' as const : 'day' as const;
    const [currentStats, previousStats, trend, usage] = await Promise.all([
      this.getOverviewStats(orgId, periodStart, undefined, repoRuleIds),
      this.getOverviewStats(orgId, previousStart, periodStart, repoRuleIds),
      this.getTrend(orgId, periodStart, granularity, repoRuleIds),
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

  private async getOverviewStats(orgId: string, from: Date, to?: Date, ruleIds?: string[]): Promise<PeriodStats> {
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
    if (ruleIds && ruleIds.length > 0) {
      conditions.push(inArray(executions.ruleId, ruleIds));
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

  private async getTrend(orgId: string, from: Date, granularity: 'hour' | 'day' = 'day', ruleIds?: string[]): Promise<TrendPoint[]> {
    const db = getDb();
    const fromStr = from.toISOString();

    const truncExpr = granularity === 'hour'
      ? sql<string>`to_char(date_trunc('hour', ${executions.startedAt}), 'YYYY-MM-DD"T"HH24:MI:SS')`
      : sql<string>`date_trunc('day', ${executions.startedAt})::date::text`;

    const conditions = [
      eq(executions.orgId, orgId),
      gte(executions.startedAt, sql`${fromStr}::timestamptz`),
    ];
    if (ruleIds && ruleIds.length > 0) {
      conditions.push(inArray(executions.ruleId, ruleIds));
    }

    const rows = await db
      .select({
        date: truncExpr,
        total: sql<number>`count(*)::int`,
        success: sql<number>`count(*) filter (where ${executions.status} = 'success')::int`,
        failure: sql<number>`count(*) filter (where ${executions.status} = 'failure')::int`,
      })
      .from(executions)
      .where(and(...conditions))
      .groupBy(sql`1`)
      .orderBy(sql`1`);

    return rows.map((r) => ({
      date: r.date,
      total: r.total,
      success: r.success,
      failure: r.failure,
    }));
  }

  async getDashboardSummary(orgId: string, repo?: string): Promise<DashboardSummary> {
    const db = getDb();

    const conditions = [eq(rules.orgId, orgId), isNotNull(rules.packId)];
    if (repo) {
      conditions.push(
        sql`(${rules.conditionConfig}->>'repo' = ${repo} OR ${rules.actionConfig}->>'repo' = ${repo})`,
      );
    }

    const allPackRules = await db
      .select({
        id: rules.id,
        name: rules.name,
        enabled: rules.enabled,
        packId: rules.packId,
        conditionConfig: rules.conditionConfig,
        actionConfig: rules.actionConfig,
      })
      .from(rules)
      .where(and(...conditions));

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

    const allRuleIds = allPackRules.map((r) => r.id);
    const now7dAgo = new Date(Date.now() - 7 * 86_400_000).toISOString();
    const nowTodayStart = new Date(new Date().setHours(0, 0, 0, 0)).toISOString();

    const orgPolicies = await db
      .select({
        id: policies.id,
        name: policies.name,
        enforcementLevel: policies.enforcementLevel,
        evaluationCount: policies.evaluationCount,
        passCount: policies.passCount,
        failCount: policies.failCount,
        repos: policies.repos,
        type: policies.type,
        isActive: policies.isActive,
      })
      .from(policies)
      .where(eq(policies.orgId, orgId))
      .limit(POLICY_LIMIT);

    if (orgPolicies.length === POLICY_LIMIT) {
      logger.warn({ orgId, count: POLICY_LIMIT }, 'Policies query hit limit — protection score may be based on partial data');
    }

    let degraded = false;
    const [allRecentFailures, allLastExecutions, allDailyTrend, allTodayExecs] = allRuleIds.length > 0
      ? await withQueryTimeout(
          ANALYTICS_TIMEOUT_MS,
          () => Promise.all([
            queryInBatches(allRuleIds, (batchIds) =>
              db.select({
                ruleId: executions.ruleId,
                count: sql<number>`count(*)::int`,
              })
              .from(executions)
              .where(and(
                eq(executions.orgId, orgId),
                eq(executions.status, 'failure'),
                gte(executions.startedAt, sql`${now24hAgo}::timestamptz`),
                inArray(executions.ruleId, batchIds),
              ))
              .groupBy(executions.ruleId),
            ),
            queryInBatches(allRuleIds, (batchIds) =>
              db.selectDistinctOn([executions.ruleId], {
                ruleId: executions.ruleId,
                startedAt: executions.startedAt,
                status: executions.status,
              })
              .from(executions)
              .where(and(
                eq(executions.orgId, orgId),
                inArray(executions.ruleId, batchIds),
              ))
              .orderBy(executions.ruleId, desc(executions.startedAt)),
            ),
            queryInBatches(allRuleIds, (batchIds) =>
              db.select({
                ruleId: executions.ruleId,
                date: sql<string>`date_trunc('day', ${executions.startedAt})::date::text`,
                total: sql<number>`count(*)::int`,
                success: sql<number>`count(*) filter (where ${executions.status} = 'success')::int`,
              })
              .from(executions)
              .where(and(
                eq(executions.orgId, orgId),
                gte(executions.startedAt, sql`${now7dAgo}::timestamptz`),
                inArray(executions.ruleId, batchIds),
              ))
              .groupBy(executions.ruleId, sql`2`)
              .orderBy(sql`2`),
            ),
            queryInBatches(allRuleIds, (batchIds) =>
              db.select({
                ruleId: executions.ruleId,
                count: sql<number>`count(*)::int`,
              })
              .from(executions)
              .where(and(
                eq(executions.orgId, orgId),
                gte(executions.startedAt, sql`${nowTodayStart}::timestamptz`),
                inArray(executions.ruleId, batchIds),
              ))
              .groupBy(executions.ruleId),
            ),
          ]),
          () => { degraded = true; return [[], [], [], []] as [never[], never[], never[], never[]]; },
        )
      : [[], [], [], []];

    const todayExecsByRule = new Map(
      allTodayExecs.map((e) => [e.ruleId, e.count]),
    );

    const zones = packs.map((pack) => {
      const packRules = rulesByPack.get(pack.id) ?? [];
      const activated = packRules.length > 0;
      if (activated) activePacks++;

      let healthStatus: DashboardSummary['zones'][0]['healthStatus'] = 'inactive';
      let lastActivity: string | null = null;
      let recentEvent: string | null = null;
      let trend: ZoneTrend | undefined;

      if (activated) {
        const ruleIds = new Set(packRules.map((r) => r.id));
        const disabledCount = packRules.filter((r) => !r.enabled).length;

        const failCount = allRecentFailures
          .filter((f) => ruleIds.has(f.ruleId))
          .reduce((sum, f) => sum + f.count, 0);

        if (failCount >= 10) {
          healthStatus = 'critical';
        } else if (disabledCount > 0 || failCount >= 3) {
          healthStatus = 'attention';
        } else {
          healthStatus = 'healthy';
        }

        const packLastExec = allLastExecutions
          .filter((e) => ruleIds.has(e.ruleId))
          .sort(
            (a, b) =>
              new Date(b.startedAt!).getTime() -
              new Date(a.startedAt!).getTime(),
          )[0];

        if (packLastExec) {
          lastActivity = packLastExec.startedAt?.toISOString() ?? null;
          const matchingRule = packRules.find(
            (r) => r.id === packLastExec.ruleId,
          );
          if (matchingRule) {
            recentEvent = `${matchingRule.name}: ${packLastExec.status}`;
          }
        }

        const packDailyData = allDailyTrend.filter((d) => ruleIds.has(d.ruleId));
        const byDate = new Map<string, { total: number; success: number }>();
        for (const row of packDailyData) {
          const existing = byDate.get(row.date) ?? { total: 0, success: 0 };
          existing.total += row.total;
          existing.success += row.success;
          byDate.set(row.date, existing);
        }
        const trendData = Array.from(byDate.values()).map(
          (d) => (d.total > 0 ? Math.round((d.success / d.total) * 100) : 0),
        );
        const checksToday = allTodayExecs
          .filter((e) => ruleIds.has(e.ruleId))
          .reduce((sum, e) => sum + e.count, 0);
        const totalForPeriod = trendData.reduce((s, v) => s + v, 0);
        const halfLen = Math.floor(trendData.length / 2);
        const currentHalf = trendData.slice(halfLen);
        const previousHalf = trendData.slice(0, halfLen);
        const currentMetric = currentHalf.length > 0 ? Math.round(currentHalf.reduce((s, v) => s + v, 0) / currentHalf.length) : null;
        const previousMetric = previousHalf.length > 0 ? Math.round(previousHalf.reduce((s, v) => s + v, 0) / previousHalf.length) : null;

        trend = {
          trendData,
          currentMetric,
          previousMetric,
          checksToday,
          issuesCaught: failCount,
        };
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
        trend,
      };
    });

    const { protectionScore, scoreFactors, improvements, scoreMeta } = calculateProtectionScore(
      allPackRules,
      orgPolicies,
      packs,
    );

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
      scoreFactors,
      improvements,
      scoreMeta,
      zones,
      activePacks,
      totalPacks,
      suggestedPacks,
      degraded: degraded || undefined,
      ...(await this.getEvalMetrics(orgId)),
    };
  }

  async getPackAnalytics(orgId: string, packId: string, period: AnalyticsPeriod = '7d', repo?: string): Promise<PackAnalytics> {
    const db = getDb();
    const days = period === '24h' ? 1 : period === '7d' ? 7 : 30;
    const granularity = period === '24h' ? 'hour' as const : 'day' as const;
    const now = new Date();
    const periodStart = new Date(now.getTime() - days * 86_400_000);
    const previousStart = new Date(now.getTime() - days * 2 * 86_400_000);

    const packConditions = [eq(rules.orgId, orgId), eq(rules.packId, packId)];
    if (repo) {
      packConditions.push(
        sql`(${rules.conditionConfig}->>'repo' = ${repo} OR ${rules.actionConfig}->>'repo' = ${repo})`,
      );
    }

    const packRules = await db
      .select({ id: rules.id, name: rules.name, conditionConfig: rules.conditionConfig, actionConfig: rules.actionConfig })
      .from(rules)
      .where(and(...packConditions));

    const ruleIds = packRules.map((r) => r.id);
    if (ruleIds.length === 0) {
      return { packId, period, trend: [], totalExecutions: 0, previousTotalExecutions: 0, successRate: 0, previousSuccessRate: 0, lastCheckedAt: null, recentEvents: [] };
    }

    const ruleNameMap = new Map(packRules.map((r) => [r.id, r.name]));
    const periodStartStr = periodStart.toISOString();
    const previousStartStr = previousStart.toISOString();

    const [trend, currentStats, previousStats, recentExecs] = await Promise.all([
      this.getTrend(orgId, periodStart, granularity, ruleIds),
      db.select({
        total: sql<number>`count(*)::int`,
        success: sql<number>`count(*) filter (where ${executions.status} = 'success')::int`,
      }).from(executions).where(and(
        eq(executions.orgId, orgId),
        inArray(executions.ruleId, ruleIds),
        gte(executions.startedAt, sql`${periodStartStr}::timestamptz`),
      )),
      db.select({
        total: sql<number>`count(*)::int`,
        success: sql<number>`count(*) filter (where ${executions.status} = 'success')::int`,
      }).from(executions).where(and(
        eq(executions.orgId, orgId),
        inArray(executions.ruleId, ruleIds),
        gte(executions.startedAt, sql`${previousStartStr}::timestamptz`),
        lt(executions.startedAt, sql`${periodStartStr}::timestamptz`),
      )),
      db.select({
        id: executions.id,
        ruleId: executions.ruleId,
        status: executions.status,
        startedAt: executions.startedAt,
        durationMs: executions.durationMs,
        actionResult: executions.actionResult,
      }).from(executions).where(and(
        eq(executions.orgId, orgId),
        inArray(executions.ruleId, ruleIds),
      )).orderBy(desc(executions.startedAt)).limit(10),
    ]);

    const cur = currentStats[0] ?? { total: 0, success: 0 };
    const prev = previousStats[0] ?? { total: 0, success: 0 };

    const lastExec = recentExecs[0];
    const recentEvents: PackAnalytics['recentEvents'] = recentExecs.map((e) => ({
      id: e.id,
      ruleId: e.ruleId,
      ruleName: ruleNameMap.get(e.ruleId) ?? 'Unknown rule',
      status: e.status as PackAnalytics['recentEvents'][0]['status'],
      detail: typeof e.actionResult === 'object' && e.actionResult !== null && 'summary' in e.actionResult
        ? String((e.actionResult as Record<string, unknown>).summary)
        : `${e.status}`,
      triggeredAt: e.startedAt?.toISOString() ?? new Date().toISOString(),
      durationMs: e.durationMs ?? 0,
    }));

    return {
      packId,
      period,
      trend,
      totalExecutions: cur.total,
      previousTotalExecutions: prev.total,
      successRate: cur.total > 0 ? Math.round((cur.success / cur.total) * 10000) / 100 : 0,
      previousSuccessRate: prev.total > 0 ? Math.round((prev.success / prev.total) * 10000) / 100 : 0,
      lastCheckedAt: lastExec?.startedAt?.toISOString() ?? null,
      recentEvents,
    };
  }

  async getHeartbeat(orgId: string, limit = 50, repo?: string): Promise<HeartbeatResponse> {
    const db = getDb();

    const heartbeatConditions = [eq(rules.orgId, orgId), isNotNull(rules.packId)];
    if (repo) {
      heartbeatConditions.push(
        sql`(${rules.conditionConfig}->>'repo' = ${repo} OR ${rules.actionConfig}->>'repo' = ${repo})`,
      );
    }

    const allPackRules = await db
      .select({ id: rules.id, packId: rules.packId, conditionConfig: rules.conditionConfig, actionConfig: rules.actionConfig })
      .from(rules)
      .where(and(...heartbeatConditions));

    const ruleIds = allPackRules.map((r) => r.id);
    if (ruleIds.length === 0) return { events: [] };

    const rulePackMap = new Map(allPackRules.map((r) => [r.id, r.packId!]));

    const rows = await db.select({
      startedAt: executions.startedAt,
      status: executions.status,
      ruleId: executions.ruleId,
    })
      .from(executions)
      .where(and(eq(executions.orgId, orgId), inArray(executions.ruleId, ruleIds)))
      .orderBy(desc(executions.startedAt))
      .limit(limit);

    return {
      events: rows.map((r) => ({
        timestamp: r.startedAt?.toISOString() ?? new Date().toISOString(),
        type: r.status === 'success' ? 'success' as const
          : r.status === 'failure' ? 'failure' as const
          : 'warning' as const,
        packId: rulePackMap.get(r.ruleId) ?? '',
      })),
    };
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
      )
      .limit(REPO_RULES_LIMIT);

    if (matched.length === REPO_RULES_LIMIT) {
      logger.warn({ orgId, repo, limit: REPO_RULES_LIMIT }, 'findRuleIdsByRepo hit limit');
    }
    return matched.map((r) => r.id);
  }

  private async getConnectedProviders(orgId: string): Promise<Set<string>> {
    const integrations = await this.integrationsService.listByOrg(orgId);
    return new Set(
      integrations
        .filter((i) => i.status === 'active')
        .map((i) => i.provider),
    );
  }

  private async getEvalMetrics(orgId: string): Promise<{
    evalFailureCount: number;
    evalHealth: number;
    evalTotal: number;
  }> {
    const db = getDb();
    const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    const [stats] = await db
      .select({
        evalTotal: sql<number>`count(*) filter (where ${policyWebhookDeliveries.evalStatus} is not null)::int`,
        evalFailed: sql<number>`count(*) filter (where ${policyWebhookDeliveries.evalStatus} = 'evaluation_failed')::int`,
      })
      .from(policyWebhookDeliveries)
      .where(
        and(
          eq(policyWebhookDeliveries.orgId, orgId),
          gte(policyWebhookDeliveries.receivedAt, since),
        ),
      );

    const evalTotal = stats?.evalTotal ?? 0;
    const evalFailed = stats?.evalFailed ?? 0;
    const evalHealth = evalTotal > 0 ? Math.round(((evalTotal - evalFailed) / evalTotal) * 100) : 100;

    return { evalFailureCount: evalFailed, evalHealth, evalTotal };
  }
}

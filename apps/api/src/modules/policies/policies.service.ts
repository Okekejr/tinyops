import { Injectable, HttpStatus } from '@nestjs/common';
import { getDb, policies, policyEvaluations, organizations } from '@tinyops/db';
import { eq, and, sql, desc, gte, inArray } from 'drizzle-orm';
import { PLAN_LIMITS, ENFORCEMENT_LEVELS, type PlanType, type CreatePolicyInput, type UpdatePolicyInput, type PolicySummary, type EnforcementHealthResponse, type EnforcementConfidence, type EvaluationStatus, type PolicyConditionGroup } from '@tinyops/shared';
import { IntegrationsService } from '../integrations/integrations.service';
import { AppException } from '../../common/app-exception';
import { logger as rootLogger } from '../../common/logger';

const log = rootLogger.child({ service: 'PoliciesService' });

@Injectable()
export class PoliciesService {
  constructor(private readonly integrationsService: IntegrationsService) {}

  async create(orgId: string, input: CreatePolicyInput) {
    await this.enforcePolicyLimit(orgId);

    if (input.conditions) {
      const warnings = await this.validateConditionProviders(orgId, input.conditions as { logic: string; conditions: Array<{ provider: string; check: string }> });
      const blocking = warnings.filter(w => w.startsWith('[BLOCKING]'));
      if (blocking.length > 0) {
        throw new AppException({
          code: 'VALIDATION_FAILED',
          message: blocking[0].replace('[BLOCKING] ', ''),
          status: HttpStatus.BAD_REQUEST,
        });
      }
    }

    const db = getDb();

    // Deduplication: check for existing active policy with same template or name
    if (input.templateId) {
      const existing = await db.query.policies.findFirst({
        where: and(
          eq(policies.orgId, orgId),
          eq(policies.templateId, input.templateId),
          eq(policies.isActive, true),
        ),
      });
      if (existing) {
        throw new AppException({
          code: 'CONFLICT',
          message: `A policy using the "${input.templateId}" template already exists: "${existing.name}"`,
          status: HttpStatus.CONFLICT,
        });
      }
    } else if (input.name) {
      const existing = await db.query.policies.findFirst({
        where: and(
          eq(policies.orgId, orgId),
          eq(policies.name, input.name),
          eq(policies.isActive, true),
        ),
      });
      if (existing) {
        throw new AppException({
          code: 'CONFLICT',
          message: `A policy named "${input.name}" already exists`,
          status: HttpStatus.CONFLICT,
        });
      }
    }

    const slug = await this.generateSlug(orgId, input.name);

    const conditions = {
      ...input.conditions,
      dataUnavailableBehavior: input.conditions.dataUnavailableBehavior ?? 'fail_closed',
    };

    const [policy] = await db
      .insert(policies)
      .values({
        orgId,
        name: input.name,
        slug,
        description: input.description,
        type: input.type,
        enforcementLevel: input.enforcementLevel ?? ENFORCEMENT_LEVELS.ADVISORY,
        conditions,
        repos: (input.repos ?? []) as unknown as Record<string, unknown>,
        message: input.message,
        templateId: input.templateId,
        isActive: true,
        advisoryStartedAt: new Date(),
      })
      .returning();

    return policy;
  }

  async findAll(
    orgId: string,
    options: {
      page?: number;
      pageSize?: number;
      filter?: string;
      search?: string;
      repo?: string;
    } = {},
  ) {
    const db = getDb();
    const page = options.page ?? 1;
    const pageSize = Math.min(options.pageSize ?? 20, 100);
    const offset = (page - 1) * pageSize;

    const conditions = [eq(policies.orgId, orgId)];

    if (options.filter === 'active') {
      conditions.push(eq(policies.isActive, true));
    }

    if (options.filter === 'attention') {
      conditions.push(eq(policies.isActive, true));
      conditions.push(this.attentionCondition());
    }

    if (options.repo) {
      conditions.push(
        sql`(${policies.repos} = '[]'::jsonb OR ${policies.repos} @> ${JSON.stringify([options.repo])}::jsonb)`,
      );
    }

    if (options.search) {
      const searchTerm = `%${options.search}%`;
      conditions.push(
        sql`(${policies.name} ILIKE ${searchTerm} OR ${policies.description} ILIKE ${searchTerm} OR ${policies.repos}::text ILIKE ${searchTerm})`,
      );
    }

    const where = conditions.length === 1 ? conditions[0] : and(...conditions)!;

    const data = await db
      .select()
      .from(policies)
      .where(where)
      .orderBy(desc(policies.createdAt))
      .limit(pageSize)
      .offset(offset);

    const [{ count }] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(policies)
      .where(where);

    return { data, total: count, page, pageSize, totalPages: Math.max(1, Math.ceil(count / pageSize)) };
  }

  async findById(id: string, orgId: string) {
    const db = getDb();
    const conditions = and(eq(policies.id, id), eq(policies.orgId, orgId));

    const [policy] = await db
      .select()
      .from(policies)
      .where(conditions)
      .limit(1);

    if (!policy) throw new AppException({ code: 'NOT_FOUND', message: 'Policy not found', status: HttpStatus.NOT_FOUND, recoverable: false });

    const readyToPromote = this.checkReadyToPromote(policy);
    const promotionProgress = this.getPromotionProgress(policy);
    return { ...policy, readyToPromote, promotionProgress };
  }

  async findByOrgAndRepo(orgId: string, repo: string) {
    const db = getDb();
    const POLICY_CEILING = 500;

    const results = await db
      .select()
      .from(policies)
      .where(
        and(
          eq(policies.orgId, orgId),
          eq(policies.isActive, true),
          sql`(${policies.repos} = '[]'::jsonb OR ${policies.repos} @> ${JSON.stringify([repo])}::jsonb)`,
        ),
      )
      .limit(POLICY_CEILING);

    if (results.length === POLICY_CEILING) {
      log.warn(
        { orgId, repo, limit: POLICY_CEILING },
        'Policy query hit ceiling — org may have too many policies for this repo',
      );
    }

    return results;
  }

  async update(id: string, orgId: string, input: UpdatePolicyInput) {
    if (input.conditions) {
      const warnings = await this.validateConditionProviders(orgId, input.conditions as { logic: string; conditions: Array<{ provider: string; check: string }> });
      const blocking = warnings.filter(w => w.startsWith('[BLOCKING]'));
      if (blocking.length > 0) {
        throw new AppException({
          code: 'VALIDATION_FAILED',
          message: blocking[0].replace('[BLOCKING] ', ''),
          status: HttpStatus.BAD_REQUEST,
        });
      }
    }

    const db = getDb();
    const existing = await this.findById(id, orgId);

    const resetAdvisory =
      input.enforcementLevel &&
      input.enforcementLevel !== existing.enforcementLevel;

    const [updated] = await db
      .update(policies)
      .set({
        ...input,
        conditions: input.conditions,
        repos: input.repos as unknown as Record<string, unknown> | undefined,
        ...(resetAdvisory
          ? {
              advisoryStartedAt: new Date(),
              evaluationCount: 0,
              passCount: 0,
              failCount: 0,
              errorCount: 0,
            }
          : {}),
        updatedAt: new Date(),
      })
      .where(eq(policies.id, id))
      .returning();

    return updated;
  }

  async delete(id: string) {
    const db = getDb();
    await db.delete(policies).where(eq(policies.id, id));
  }

  async activate(id: string) {
    const db = getDb();
    const [updated] = await db
      .update(policies)
      .set({ isActive: true, updatedAt: new Date() })
      .where(eq(policies.id, id))
      .returning();
    return updated;
  }

  async deactivate(id: string) {
    const db = getDb();
    const [updated] = await db
      .update(policies)
      .set({ isActive: false, updatedAt: new Date() })
      .where(eq(policies.id, id))
      .returning();
    return updated;
  }

  async promote(id: string, orgId: string) {
    const existing = await this.findById(id, orgId);
    const nextLevel =
      existing.enforcementLevel === ENFORCEMENT_LEVELS.ADVISORY
        ? ENFORCEMENT_LEVELS.WARN
        : existing.enforcementLevel === ENFORCEMENT_LEVELS.WARN
          ? ENFORCEMENT_LEVELS.BLOCK
          : null;

    if (!nextLevel) {
      throw new AppException({ code: 'FORBIDDEN', message: 'Policy is already at the highest enforcement level', status: HttpStatus.FORBIDDEN, recoverable: false });
    }

    const db = getDb();
    const [updated] = await db
      .update(policies)
      .set({
        enforcementLevel: nextLevel,
        advisoryStartedAt: new Date(),
        evaluationCount: 0,
        passCount: 0,
        failCount: 0,
        errorCount: 0,
        updatedAt: new Date(),
      })
      .where(eq(policies.id, id))
      .returning();

    return updated;
  }

  async incrementErrorCount(id: string) {
    const db = getDb();
    await db
      .update(policies)
      .set({
        errorCount: sql`${policies.errorCount} + 1`,
      })
      .where(eq(policies.id, id));
  }

  async updateStats(id: string, passed: boolean) {
    const db = getDb();
    await db
      .update(policies)
      .set({
        evaluationCount: sql`${policies.evaluationCount} + 1`,
        ...(passed
          ? { passCount: sql`${policies.passCount} + 1` }
          : { failCount: sql`${policies.failCount} + 1` }),
        lastEvaluatedAt: new Date(),
      })
      .where(eq(policies.id, id));
  }

  async tripCircuitBreaker(id: string) {
    const db = getDb();
    await db
      .update(policies)
      .set({
        circuitBreakerTrippedAt: new Date(),
        circuitBreakerTripCount: sql`${policies.circuitBreakerTripCount} + 1`,
      })
      .where(eq(policies.id, id));
  }

  async resetCircuitBreaker(id: string) {
    const db = getDb();
    await db
      .update(policies)
      .set({
        circuitBreakerTrippedAt: null,
        circuitBreakerTripCount: 0,
        errorCount: 0,
      })
      .where(eq(policies.id, id));
  }

  async clearCircuitBreaker(id: string) {
    const db = getDb();
    await db
      .update(policies)
      .set({ circuitBreakerTrippedAt: null })
      .where(eq(policies.id, id));
  }

  async pauseAll(orgId: string) {
    const db = getDb();
    await db
      .update(policies)
      .set({ isActive: false, updatedAt: new Date() })
      .where(and(eq(policies.orgId, orgId), eq(policies.isActive, true)));
  }

  async resumeAll(orgId: string) {
    const db = getDb();
    await db
      .update(policies)
      .set({ isActive: true, updatedAt: new Date() })
      .where(and(eq(policies.orgId, orgId), eq(policies.isActive, false)));
  }

  async getEvaluations(policyId: string, orgId: string, page = 1, pageSize = 20) {
    const db = getDb();
    const offset = (page - 1) * pageSize;
    const rows = await db
      .select()
      .from(policyEvaluations)
      .where(and(
        eq(policyEvaluations.policyId, policyId),
        eq(policyEvaluations.orgId, orgId),
      ))
      .orderBy(desc(policyEvaluations.evaluatedAt))
      .limit(pageSize)
      .offset(offset);
    return rows;
  }

  async getSummary(orgId: string): Promise<PolicySummary> {
    const db = getDb();

    const [stats] = await db
      .select({
        total: sql<number>`count(*)::int`,
        active: sql<number>`count(*) filter (where ${policies.isActive} = true)::int`,
        totalEvaluations: sql<number>`coalesce(sum(${policies.evaluationCount}), 0)::int`,
        totalPasses: sql<number>`coalesce(sum(${policies.passCount}), 0)::int`,
        totalErrors: sql<number>`coalesce(sum(${policies.errorCount}), 0)::int`,
        lastEvaluatedAt: sql<string | null>`max(${policies.lastEvaluatedAt})`,
      })
      .from(policies)
      .where(eq(policies.orgId, orgId));

    const coverageRows = await db
      .select({ repos: policies.repos })
      .from(policies)
      .where(and(eq(policies.orgId, orgId), eq(policies.isActive, true)))
      .limit(1000);

    const hasAllReposPolicy = coverageRows.some((r) => (r.repos as string[]).length === 0);
    const coveredRepos = new Set(coverageRows.flatMap((r) => r.repos as string[]));

    const [health] = await db
      .select({
        healthy: sql<number>`count(*) filter (where ${policies.isActive} = true AND NOT (${this.attentionCondition()}))::int`,
        attention: sql<number>`count(*) filter (where ${policies.isActive} = true AND (${this.attentionCondition()}))::int`,
        paused: sql<number>`count(*) filter (where ${policies.isActive} = false)::int`,
      })
      .from(policies)
      .where(eq(policies.orgId, orgId));

    const complianceRate = stats.totalEvaluations > 0
      ? Math.round((stats.totalPasses / stats.totalEvaluations) * 100)
      : null;

    const totalAttempts = stats.totalEvaluations + stats.totalErrors;
    const evaluationReliabilityRate = totalAttempts > 0
      ? Math.round(((totalAttempts - stats.totalErrors) / totalAttempts) * 100)
      : null;

    return {
      total: stats.total,
      active: stats.active,
      attentionCount: health.attention,
      complianceRate,
      totalEvaluations: stats.totalEvaluations,
      totalPasses: stats.totalPasses,
      totalErrors: stats.totalErrors,
      evaluationReliabilityRate,
      lastEvaluatedAt: stats.lastEvaluatedAt,
      coveredRepoCount: coveredRepos.size,
      hasAllReposPolicy,
      healthDistribution: {
        healthy: health.healthy,
        attention: health.attention,
        paused: health.paused,
      },
    };
  }

  async validateConditionProviders(orgId: string, conditions: { logic: string; conditions: Array<{ provider: string; check: string }> }) {
    const warnings: string[] = [];

    let integrations: Array<{ provider: string; status: string }>;
    try {
      integrations = await this.integrationsService.listByOrg(orgId) as Array<{ provider: string; status: string }>;
    } catch {
      return warnings;
    }

    const checkedProviders = new Set<string>();
    for (const condition of conditions.conditions) {
      if (!checkedProviders.has(condition.provider)) {
        checkedProviders.add(condition.provider);

        const connected = integrations.some(
          (i) => i.provider === condition.provider && i.status === 'active',
        );
        if (!connected) {
          warnings.push(`Provider "${condition.provider}" is not connected. This policy will error on every evaluation until you connect it.`);
        }
      }

      try {
        const providerChecks = this.integrationsService.getChecks(condition.provider);
        const matchedCheck = providerChecks.find(c => c.name === condition.check);
        if (matchedCheck && matchedCheck.status && matchedCheck.status !== 'live') {
          warnings.push(`[BLOCKING] Check "${condition.check}" is not yet available for ${condition.provider}. Choose a different check.`);
        }
      } catch {
        // Provider not registered — connectivity check above already flagged this
      }
    }

    return warnings;
  }

  private checkReadyToPromote(policy: typeof policies.$inferSelect): boolean {
    if (policy.enforcementLevel === ENFORCEMENT_LEVELS.BLOCK) return false;
    if (!policy.advisoryStartedAt) return false;

    const daysSinceAdvisory =
      (Date.now() - new Date(policy.advisoryStartedAt).getTime()) /
      (1000 * 60 * 60 * 24);
    const hasEnoughEvaluations = (policy.evaluationCount ?? 0) >= 10;

    return daysSinceAdvisory >= 7 && hasEnoughEvaluations;
  }

  private getPromotionProgress(policy: typeof policies.$inferSelect): {
    daysSinceAdvisory: number;
    daysRequired: number;
    evaluationCount: number;
    evaluationsRequired: number;
    readyToPromote: boolean;
  } | null {
    if (policy.enforcementLevel === ENFORCEMENT_LEVELS.BLOCK) return null;
    if (!policy.advisoryStartedAt) return null;

    const daysSinceAdvisory =
      (Date.now() - new Date(policy.advisoryStartedAt).getTime()) /
      (1000 * 60 * 60 * 24);
    const evaluationCount = policy.evaluationCount ?? 0;

    return {
      daysSinceAdvisory: Math.floor(daysSinceAdvisory * 10) / 10,
      daysRequired: 7,
      evaluationCount,
      evaluationsRequired: 10,
      readyToPromote: daysSinceAdvisory >= 7 && evaluationCount >= 10,
    };
  }

  private async generateSlug(orgId: string, name: string): Promise<string> {
    const base = name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 60);
    let slug = base;
    const MAX_RETRIES = 20;
    const db = getDb();
    for (let i = 0; i < MAX_RETRIES; i++) {
      const existing = await db
        .select({ id: policies.id })
        .from(policies)
        .where(and(eq(policies.orgId, orgId), eq(policies.slug, slug)))
        .limit(1);
      if (existing.length === 0) return slug;
      slug = `${base}-${i + 2}`;
    }
    return `${base}-${Date.now().toString(36)}`;
  }

  async duplicate(id: string, orgId: string, newName?: string) {
    const source = await this.findById(id, orgId);
    await this.enforcePolicyLimit(orgId);

    const name = (newName ?? `Copy of ${source.name}`).slice(0, 64);
    const slug = await this.generateSlug(orgId, name);
    const db = getDb();
    const [copy] = await db
      .insert(policies)
      .values({
        orgId,
        name,
        slug,
        description: source.description,
        type: source.type,
        enforcementLevel: ENFORCEMENT_LEVELS.ADVISORY,
        conditions: source.conditions,
        repos: source.repos as unknown as Record<string, unknown>,
        message: source.message,
        isActive: false,
        advisoryStartedAt: new Date(),
      })
      .returning();
    return copy;
  }

  async bulkAction(
    orgId: string,
    policyIds: string[],
    action: 'activate' | 'deactivate' | 'delete',
  ): Promise<{ succeeded: number; failed: number; errors?: Array<{ policyId: string; error: string }> }> {
    const db = getDb();

    const validPolicies = await db
      .select({ id: policies.id })
      .from(policies)
      .where(and(
        inArray(policies.id, policyIds),
        eq(policies.orgId, orgId),
      ));

    const validIdSet = new Set(validPolicies.map(p => p.id));
    const errors: Array<{ policyId: string; error: string }> = policyIds
      .filter(id => !validIdSet.has(id))
      .map(id => ({ policyId: id, error: 'Policy not found or access denied' }));

    const validIds = Array.from(validIdSet);

    if (validIds.length === 0) {
      return { succeeded: 0, failed: errors.length, ...(errors.length > 0 ? { errors } : {}) };
    }

    if (action === 'activate') {
      await db
        .update(policies)
        .set({ isActive: true, updatedAt: new Date() })
        .where(inArray(policies.id, validIds));
    } else if (action === 'deactivate') {
      await db
        .update(policies)
        .set({ isActive: false, updatedAt: new Date() })
        .where(inArray(policies.id, validIds));
    } else {
      await db
        .delete(policies)
        .where(inArray(policies.id, validIds));
    }

    return {
      succeeded: validIds.length,
      failed: errors.length,
      ...(errors.length > 0 ? { errors } : {}),
    };
  }

  async getAttentionCount(orgId: string): Promise<number> {
    const db = getDb();
    const [{ count }] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(policies)
      .where(
        and(
          eq(policies.orgId, orgId),
          eq(policies.isActive, true),
          this.attentionCondition(),
        ),
      );
    return count;
  }

  async getRecentErrorTrend(orgId: string, hours = 24): Promise<number[]> {
    const db = getDb();
    const cappedHours = Math.min(Math.max(hours, 1), 168);
    const cutoff = new Date(Date.now() - cappedHours * 3_600_000);

    const rows = await db
      .select({
        hour: sql<string>`date_trunc('hour', ${policyEvaluations.evaluatedAt})`,
        errorCount: sql<number>`count(*) filter (where ${policyEvaluations.status} in ('error', 'timeout'))::int`,
      })
      .from(policyEvaluations)
      .where(
        and(
          eq(policyEvaluations.orgId, orgId),
          gte(policyEvaluations.evaluatedAt, cutoff),
        ),
      )
      .groupBy(sql`date_trunc('hour', ${policyEvaluations.evaluatedAt})`)
      .orderBy(sql`date_trunc('hour', ${policyEvaluations.evaluatedAt})`);

    const errorsByHour = new Map(rows.map((r) => [new Date(r.hour).getTime(), r.errorCount]));
    const result: number[] = [];
    for (let i = cappedHours - 1; i >= 0; i--) {
      const hourStart = new Date(Date.now() - i * 3_600_000);
      hourStart.setUTCMinutes(0, 0, 0);
      result.push(errorsByHour.get(hourStart.getTime()) ?? 0);
    }
    return result;
  }

  async getHealthStatus(orgId: string): Promise<{ reliabilityRate: number | null; recentErrorCount: number }> {
    const db = getDb();
    const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 3_600_000);

    const [stats] = await db
      .select({
        totalRecent: sql<number>`count(*)::int`,
        errorsRecent: sql<number>`count(*) filter (where ${policyEvaluations.status} in ('error', 'timeout'))::int`,
      })
      .from(policyEvaluations)
      .where(
        and(
          eq(policyEvaluations.orgId, orgId),
          gte(policyEvaluations.evaluatedAt, sevenDaysAgo),
        ),
      );

    return {
      reliabilityRate: stats.totalRecent > 0
        ? Math.round(((stats.totalRecent - stats.errorsRecent) / stats.totalRecent) * 100)
        : null,
      recentErrorCount: stats.errorsRecent,
    };
  }

  async getEnforcementHealth(orgId: string): Promise<EnforcementHealthResponse> {
    const db = getDb();
    const twentyFourHoursAgo = new Date(Date.now() - 24 * 3_600_000);

    const activePolicies = await db
      .select({ id: policies.id, slug: policies.slug })
      .from(policies)
      .where(and(eq(policies.orgId, orgId), eq(policies.isActive, true)))
      .limit(100);

    if (activePolicies.length === 0) {
      return { overallConfidence: null, policies: [], recentErrors: 0, hasActiveCircuitBreakers: 0 };
    }

    const policyIds = activePolicies.map(p => p.id);

    const statsRows = await db
      .select({
        policyId: policyEvaluations.policyId,
        total: sql<number>`count(*)::int`,
        errors: sql<number>`count(*) filter (where ${policyEvaluations.status} = 'error')::int`,
        timeouts: sql<number>`count(*) filter (where ${policyEvaluations.status} = 'timeout')::int`,
        cbSkips: sql<number>`count(*) filter (where ${policyEvaluations.status} = 'circuit_breaker_skip')::int`,
        lastHealthy: sql<string>`max(${policyEvaluations.evaluatedAt}) filter (where ${policyEvaluations.status} = 'evaluated')`,
      })
      .from(policyEvaluations)
      .where(
        and(
          inArray(policyEvaluations.policyId, policyIds),
          gte(policyEvaluations.evaluatedAt, twentyFourHoursAgo),
        ),
      )
      .groupBy(policyEvaluations.policyId);

    const allSegments = await db
      .select({
        policyId: policyEvaluations.policyId,
        evaluatedAt: policyEvaluations.evaluatedAt,
        status: policyEvaluations.status,
        passed: policyEvaluations.passed,
      })
      .from(policyEvaluations)
      .where(
        and(
          inArray(policyEvaluations.policyId, policyIds),
          gte(policyEvaluations.evaluatedAt, twentyFourHoursAgo),
        ),
      )
      .orderBy(desc(policyEvaluations.evaluatedAt))
      .limit(500);

    const statsMap = new Map(statsRows.map(s => [s.policyId, s]));
    const segmentsByPolicy = new Map<string, typeof allSegments>();
    for (const seg of allSegments) {
      const list = segmentsByPolicy.get(seg.policyId) ?? [];
      if (list.length < 50) list.push(seg);
      segmentsByPolicy.set(seg.policyId, list);
    }

    const policyConfidences: EnforcementConfidence[] = activePolicies.map(policy => {
      const stats = statsMap.get(policy.id) ?? { total: 0, errors: 0, timeouts: 0, cbSkips: 0, lastHealthy: null };
      const segments = segmentsByPolicy.get(policy.id) ?? [];
      const successful = stats.total - stats.errors - stats.timeouts - stats.cbSkips;
      const confidence = stats.total > 0 ? Math.round((successful / stats.total) * 100) : null;

      return {
        policyId: policy.id,
        policySlug: policy.slug,
        confidence,
        totalAttempts: stats.total,
        successfulEvals: successful,
        errors: stats.errors,
        timeouts: stats.timeouts,
        circuitBreakerSkips: stats.cbSkips,
        lastHealthyEval: stats.lastHealthy,
        segments: segments.map(s => ({
          evaluatedAt: s.evaluatedAt?.toISOString() ?? new Date().toISOString(),
          status: s.status as EvaluationStatus,
          passed: s.passed,
        })),
      };
    });

    const overallTotal = policyConfidences.reduce((a, p) => a + p.totalAttempts, 0);
    const overallSuccessful = policyConfidences.reduce((a, p) => a + p.successfulEvals, 0);
    const overallConfidence = overallTotal > 0 ? Math.round((overallSuccessful / overallTotal) * 100) : null;

    return {
      overallConfidence,
      policies: policyConfidences,
      recentErrors: policyConfidences.reduce((a, p) => a + p.errors + p.timeouts, 0),
      hasActiveCircuitBreakers: policyConfidences.filter(p => p.circuitBreakerSkips > 0).length,
    };
  }

  private attentionCondition() {
    return sql`(
      (${policies.circuitBreakerTrippedAt} IS NOT NULL
       AND ${policies.circuitBreakerTrippedAt} > NOW() - INTERVAL '30 minutes')
      OR (COALESCE(${policies.errorCount}, 0) > 0
          AND (COALESCE(${policies.evaluationCount}, 0) + COALESCE(${policies.errorCount}, 0)) >= 5
          AND COALESCE(${policies.errorCount}, 0)::float / (COALESCE(${policies.evaluationCount}, 0) + COALESCE(${policies.errorCount}, 0))::float > 0.05)
      OR (COALESCE(${policies.evaluationCount}, 0) >= 5
          AND COALESCE(${policies.failCount}, 0)::float / GREATEST(COALESCE(${policies.evaluationCount}, 0), 1)::float > 0.2)
    )`;
  }

  private async enforcePolicyLimit(orgId: string) {
    const db = getDb();
    const [org] = await db
      .select()
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);

    const plan = (org?.plan ?? 'free') as PlanType;
    const limit = PLAN_LIMITS[plan].maxPolicies;
    if (limit === -1) return;

    const [{ count }] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(policies)
      .where(eq(policies.orgId, orgId));

    if (count >= limit) {
      throw new AppException({
        code: 'PLAN_LIMIT_EXCEEDED',
        message: `You've reached the ${limit}-policy limit on the ${plan} plan. Upgrade to add more.`,
        status: HttpStatus.FORBIDDEN,
        details: { resource: 'policy' },
      });
    }
  }

  async findEvaluation(evaluationId: string, orgId: string) {
    const db = getDb();
    const [evaluation] = await db
      .select({
        id: policyEvaluations.id,
        policyId: policyEvaluations.policyId,
        repo: policyEvaluations.repo,
        prNumber: policyEvaluations.prNumber,
        sha: policyEvaluations.sha,
        passed: policyEvaluations.passed,
        conditionResults: policyEvaluations.conditionResults,
      })
      .from(policyEvaluations)
      .innerJoin(policies, eq(policies.id, policyEvaluations.policyId))
      .where(and(
        eq(policyEvaluations.id, evaluationId),
        eq(policies.orgId, orgId),
      ))
      .limit(1);

    return evaluation ?? null;
  }

  async getUnhardenedCount(orgId: string) {
    const db = getDb();
    const all = await db
      .select({ conditions: policies.conditions })
      .from(policies)
      .where(and(
        eq(policies.orgId, orgId),
        eq(policies.isActive, true),
      ))
      .limit(200);

    const count = all.filter((p) => {
      if (p.conditions == null || typeof p.conditions !== 'object' || Array.isArray(p.conditions)) return false;
      const cond = p.conditions as unknown as Record<string, unknown>;
      if (!Array.isArray(cond.conditions)) return false;
      return !(cond as unknown as PolicyConditionGroup).dataUnavailableBehavior;
    }).length;

    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const [outageRow] = await db
      .select({ count: sql<number>`count(*)` })
      .from(policyEvaluations)
      .innerJoin(policies, eq(policies.id, policyEvaluations.policyId))
      .where(and(
        eq(policies.orgId, orgId),
        gte(policyEvaluations.evaluatedAt, thirtyDaysAgo),
        sql`${policyEvaluations.conditionResults}::jsonb @> '[{"dataUnavailable": true}]'`,
      ))
      .limit(1);

    return { count, recentOutageCount: outageRow?.count ?? 0 };
  }

  async hardenAllPolicies(orgId: string) {
    const db = getDb();

    const unhardened = await db
      .select({ id: policies.id, conditions: policies.conditions })
      .from(policies)
      .where(and(
        eq(policies.orgId, orgId),
        eq(policies.isActive, true),
      ))
      .limit(200);

    const toUpdate = unhardened.filter((p) => {
      if (p.conditions == null || typeof p.conditions !== 'object' || Array.isArray(p.conditions)) return false;
      const cond = p.conditions as unknown as Record<string, unknown>;
      if (!Array.isArray(cond.conditions)) return false;
      return !(cond as unknown as PolicyConditionGroup).dataUnavailableBehavior;
    });

    if (toUpdate.length === 0) {
      return { updated: 0, message: 'All policies already have explicit data unavailability behavior' };
    }

    const ids = toUpdate.map((p) => p.id);
    await db
      .update(policies)
      .set({
        conditions: sql`jsonb_set(${policies.conditions}, '{dataUnavailableBehavior}', '"fail_closed"')`,
        updatedAt: new Date(),
      })
      .where(inArray(policies.id, ids));

    return { updated: toUpdate.length, message: `${toUpdate.length} policies updated to "Block deploy" behavior` };
  }
}

import { Injectable, Logger } from '@nestjs/common';
import { getDb, policyEvaluations } from '@tinyops/db';
import { eq, and, gte, sql } from 'drizzle-orm';
import type { EnforcementLevel, ConditionEvalResult, PolicyConditionGroup } from '@tinyops/shared';
import { ConditionService } from '../engine/condition.service';
import { IntegrationsService } from '../integrations/integrations.service';
import { PoliciesService } from './policies.service';

interface EvaluationResult {
  policyId: string;
  policySlug: string;
  passed: boolean;
  enforcementLevel: EnforcementLevel;
  statusPosted: string;
  conditionResults: ConditionEvalResult[];
  violationMessage?: string;
}

const EVALUATION_TIMEOUT_MS = 5_000;
const CIRCUIT_BREAKER_THRESHOLD = 0.8;
const CIRCUIT_BREAKER_MIN_EVALS = 5;
const CIRCUIT_BREAKER_COOLDOWN_MS = 30 * 60 * 1000;

@Injectable()
export class EnforcementService {
  private readonly logger = new Logger(EnforcementService.name);

  constructor(
    private readonly conditionService: ConditionService,
    private readonly integrationsService: IntegrationsService,
    private readonly policiesService: PoliciesService,
  ) {}

  async evaluatePoliciesForPR(
    orgId: string,
    repo: string,
    prNumber: number,
    sha: string,
  ): Promise<EvaluationResult[]> {
    const deadline = Date.now() + EVALUATION_TIMEOUT_MS;

    const matchingPolicies = await this.policiesService.findByOrgAndRepo(orgId, repo);
    if (matchingPolicies.length === 0) return [];

    const uniqueChecks = new Set<string>();
    for (const policy of matchingPolicies) {
      const conditions = policy.conditions as unknown as PolicyConditionGroup;
      for (const c of conditions.conditions) {
        uniqueChecks.add(`${c.provider}:${c.check}`);
      }
    }

    const dataMap = new Map<string, unknown>();
    const fetchPromises = [...uniqueChecks].map(async (key) => {
      const [provider, check] = key.split(':');
      try {
        const data = await this.integrationsService.fetchData(orgId, provider, check, { repo, prNumber });
        dataMap.set(key, data);
      } catch (err) {
        this.logger.warn(`Failed to fetch ${key} for org ${orgId}: ${err}`);
        dataMap.set(key, null);
      }
    });

    await Promise.allSettled(fetchPromises);

    const results: EvaluationResult[] = [];

    const evaluationPromises = matchingPolicies.map(async (policy) => {
      if (Date.now() > deadline) {
        return this.postTimeoutStatus(orgId, repo, sha, policy.slug);
      }

      try {
        const circuitOpen = await this.checkCircuitBreaker(policy);
        if (circuitOpen) {
          return this.postCircuitBreakerStatus(orgId, repo, sha, policy.slug);
        }

        const startTime = Date.now();
        const conditions = policy.conditions as unknown as PolicyConditionGroup;
        const { passed, results: conditionResults } = this.conditionService.evaluateGroup(
          conditions,
          dataMap,
        );

        const enforcementLevel = policy.enforcementLevel as EnforcementLevel;
        const statusState = this.determineStatusState(enforcementLevel, passed);
        const description = this.formatDescription(policy.slug, enforcementLevel, passed, conditionResults);
        const violationMessage = passed ? undefined : (policy.message ?? description);

        const db = getDb();
        const [evaluation] = await db
          .insert(policyEvaluations)
          .values({
            orgId,
            policyId: policy.id,
            repo,
            prNumber,
            sha,
            passed,
            enforcementLevel,
            conditionResults: conditionResults as unknown as Record<string, unknown>,
            statusPosted: statusState,
            violationMessage,
            durationMs: Date.now() - startTime,
          })
          .returning();

        await this.policiesService.updateStats(policy.id, passed);

        const frontendUrl = process.env.FRONTEND_URL ?? 'http://localhost:3000';
        const targetUrl = evaluation
          ? `${frontendUrl}/violations/${evaluation.id}?policy=${encodeURIComponent(policy.name)}&passed=${evaluation.passed}`
          : undefined;

        await this.postCommitStatus(orgId, repo, sha, {
          state: statusState,
          context: `TinyOps/${policy.slug}`,
          description,
          target_url: targetUrl,
        });

        if (enforcementLevel === 'warn' && !passed) {
          await this.postPrComment(orgId, repo, prNumber, policy, conditionResults);
        }

        const result: EvaluationResult = {
          policyId: policy.id,
          policySlug: policy.slug,
          passed,
          enforcementLevel,
          statusPosted: statusState,
          conditionResults,
          violationMessage,
        };
        results.push(result);

        if (!passed) {
          await this.checkAndTripCircuitBreaker(policy.id);
        }
      } catch (err) {
        this.logger.error(`Fail-open for policy ${policy.slug}: ${err}`);
        await this.postFailOpenStatus(orgId, repo, sha, policy.slug, String(err));
      }
    });

    await Promise.allSettled(evaluationPromises);

    return results;
  }

  private determineStatusState(level: EnforcementLevel, passed: boolean): string {
    if (passed) return 'success';
    switch (level) {
      case 'advisory':
        return 'success';
      case 'warn':
        return 'success';
      case 'block':
        return 'failure';
      default:
        return 'success';
    }
  }

  private formatDescription(
    slug: string,
    level: EnforcementLevel,
    passed: boolean,
    results: ConditionEvalResult[],
  ): string {
    if (passed) return 'All checks passing';

    const failedResult = results.find((r) => !r.passed);
    const reason = failedResult?.message ?? 'Condition not met';
    const shortReason = reason.length > 100 ? reason.slice(0, 97) + '...' : reason;

    switch (level) {
      case 'advisory':
        return `Advisory: ${shortReason}`.slice(0, 140);
      case 'warn':
        return `${shortReason} (warning only)`.slice(0, 140);
      case 'block':
        return shortReason.slice(0, 140);
      default:
        return shortReason.slice(0, 140);
    }
  }

  private async postCommitStatus(
    orgId: string,
    repo: string,
    sha: string,
    params: { state: string; context: string; description: string; target_url?: string },
  ) {
    try {
      await this.integrationsService.executeAction(orgId, 'github', 'set_commit_status', {
        sha,
        state: params.state,
        context: params.context,
        description: params.description,
        target_url: params.target_url,
      }, { repo });
    } catch (err) {
      this.logger.error(`Failed to post commit status: ${err}`);
    }
  }

  private async postPrComment(
    orgId: string,
    repo: string,
    prNumber: number,
    policy: { name: string; slug: string; message?: string | null },
    conditionResults: ConditionEvalResult[],
  ) {
    const failedConditions = conditionResults
      .filter((r) => !r.passed)
      .map((r) => `- ${r.message}`)
      .join('\n');

    const body = [
      `**TinyOps Policy Warning: ${policy.name}**`,
      '',
      policy.message ?? 'Policy conditions were not met.',
      '',
      'Details:',
      failedConditions,
      '',
      '_This is a warning — merging is still allowed._',
    ].join('\n');

    try {
      await this.integrationsService.executeAction(orgId, 'github', 'pr_comment', {
        body,
        number: prNumber,
      }, { repo });
    } catch (err) {
      this.logger.warn(`Failed to post PR comment: ${err}`);
    }
  }

  private async checkCircuitBreaker(
    policy: { id: string; circuitBreakerTrippedAt?: Date | null },
  ): Promise<boolean> {
    if (policy.circuitBreakerTrippedAt) {
      const elapsed = Date.now() - new Date(policy.circuitBreakerTrippedAt).getTime();
      if (elapsed < CIRCUIT_BREAKER_COOLDOWN_MS) return true;
      await this.policiesService.clearCircuitBreaker(policy.id);
    }
    return false;
  }

  private async checkAndTripCircuitBreaker(policyId: string) {
    const db = getDb();
    const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);

    const recentEvals = await db
      .select({
        total: sql<number>`count(*)`,
        failed: sql<number>`count(*) filter (where ${policyEvaluations.passed} = false)`,
      })
      .from(policyEvaluations)
      .where(
        and(
          eq(policyEvaluations.policyId, policyId),
          gte(policyEvaluations.evaluatedAt, oneHourAgo),
        ),
      );

    const { total, failed } = recentEvals[0] ?? { total: 0, failed: 0 };
    if (total >= CIRCUIT_BREAKER_MIN_EVALS && failed / total > CIRCUIT_BREAKER_THRESHOLD) {
      await this.policiesService.tripCircuitBreaker(policyId);
      this.logger.warn(`Circuit breaker tripped for policy ${policyId}: ${failed}/${total} failures in last hour`);
    }
  }

  private async postTimeoutStatus(orgId: string, repo: string, sha: string, slug: string) {
    await this.postCommitStatus(orgId, repo, sha, {
      state: 'success',
      context: `TinyOps/${slug}`,
      description: 'Check timed out (passed by default)',
    });
  }

  private async postCircuitBreakerStatus(orgId: string, repo: string, sha: string, slug: string) {
    await this.postCommitStatus(orgId, repo, sha, {
      state: 'success',
      context: `TinyOps/${slug}`,
      description: 'Check paused (investigating)',
    });
  }

  private async postFailOpenStatus(orgId: string, repo: string, sha: string, slug: string, error: string) {
    await this.postCommitStatus(orgId, repo, sha, {
      state: 'success',
      context: `TinyOps/${slug}`,
      description: 'Check unavailable (passed by default)',
    });
  }
}

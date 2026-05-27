import { Injectable, HttpStatus } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Queue } from 'bullmq';
import { getDb, policyEvaluations } from '@tinyops/db';
import { eq, and, gte, sql } from 'drizzle-orm';
import type { EnforcementLevel, ConditionEvalResult, PolicyConditionGroup, ConditionConfig, DryRunResult } from '@tinyops/shared';
import { ENFORCEMENT_LEVELS, policyConditionGroupSchema } from '@tinyops/shared';
import { AppException } from '../../common/app-exception';
import { ConditionService } from '../engine/condition.service';
import { IntegrationsService } from '../integrations/integrations.service';
import { ProviderCheckUnavailableError } from '../integrations/errors';
import { PoliciesService } from './policies.service';
import { EnforcementGapTracker } from './enforcement-gap-tracker';
import { logger as rootLogger } from '../../common/logger';
import { appConfig } from '../../common/app-config';
import { QUEUE_NAMES } from '../../common/queue-config';
import { githubBatch } from '../../common/utils/github-batch';

const log = rootLogger.child({ service: 'EnforcementService' });

const FETCH_TIMEOUT_MS = 3_000;
const COMPOSITE_KEY_SEP = '||';

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([
    promise.finally(() => clearTimeout(timer)),
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('Fetch timeout')), ms);
    }),
  ]);
}

interface EvaluationResult {
  policyId: string;
  policySlug: string;
  passed: boolean;
  enforcementLevel: EnforcementLevel;
  statusPosted: string;
  conditionResults: ConditionEvalResult[];
  violationMessage?: string;
  dataConfidence?: {
    total: number;
    available: number;
    failed: Array<{ key: string; error: string }>;
  };
}

interface EvaluationBatchResult {
  results: EvaluationResult[];
  attempted: number;
  succeeded: number;
  failed: number;
  skipped: number;
  failedPolicySlugs: string[];
}

function sanitizeErrorForNotification(msg: string): string {
  const firstLine = msg.split('\n')[0].slice(0, 200);
  return firstLine.replace(/https?:\/\/[^\s]+/g, '[url-redacted]');
}

const EVALUATION_TIMEOUT_MS = 5_000;
const FETCH_RETRY_DELAYS_MS = [0, 1_000, 2_000];
const CIRCUIT_BREAKER_THRESHOLD = 0.8;
const CIRCUIT_BREAKER_MIN_EVALS = 5;
const CIRCUIT_BREAKER_COOLDOWN_MS = 30 * 60 * 1000;

@Injectable()
export class EnforcementService {

  constructor(
    private readonly conditionService: ConditionService,
    private readonly integrationsService: IntegrationsService,
    private readonly policiesService: PoliciesService,
    @InjectQueue(QUEUE_NAMES.NOTIFICATION_TRIGGERS) private readonly triggerQueue: Queue,
    private readonly eventEmitter: EventEmitter2,
    private readonly gapTracker: EnforcementGapTracker,
  ) {}

  async evaluatePoliciesForPR(
    orgId: string,
    repo: string,
    prNumber: number,
    sha: string,
  ): Promise<EvaluationBatchResult> {
    const matchingPolicies = await this.policiesService.findByOrgAndRepo(orgId, repo);
    if (matchingPolicies.length === 0) {
      return { results: [], attempted: 0, succeeded: 0, failed: 0, skipped: 0, failedPolicySlugs: [] };
    }

    const uniqueChecks = new Set<string>();
    for (const policy of matchingPolicies) {
      const conditions = this.parseConditions(policy, orgId);
      if (!conditions) continue;
      for (const c of conditions.conditions) {
        uniqueChecks.add(`${c.provider}${COMPOSITE_KEY_SEP}${c.check}`);
      }
    }

    const dataMap = new Map<string, unknown>();
    const dataFetchErrors: Array<{ key: string; error: string; attempts?: number }> = [];
    const fetchPromises = [...uniqueChecks].map(async (key) => {
      const sepIdx = key.indexOf(COMPOSITE_KEY_SEP);
      const provider = key.slice(0, sepIdx);
      const check = key.slice(sepIdx + COMPOSITE_KEY_SEP.length);
      let lastError: Error | undefined;

      for (let attempt = 0; attempt < FETCH_RETRY_DELAYS_MS.length; attempt++) {
        if (attempt > 0) {
          await new Promise((r) => setTimeout(r, FETCH_RETRY_DELAYS_MS[attempt]));
        }

        try {
          const data = await withTimeout(
            this.integrationsService.fetchData(orgId, provider, check, { repo, prNumber }),
            FETCH_TIMEOUT_MS,
          );
          dataMap.set(key, data);
          return;
        } catch (err) {
          if (err instanceof ProviderCheckUnavailableError) {
            log.warn({ check, provider }, 'Skipping unavailable check in policy evaluation');
            dataMap.set(key, { skipped: true });
            return;
          }
          lastError = err instanceof Error ? err : new Error(String(err));
        }
      }

      log.warn(
        { check: key, orgId, attempts: FETCH_RETRY_DELAYS_MS.length, error: lastError?.message },
        'Failed to fetch data after retries',
      );
      dataMap.set(key, null);
      dataFetchErrors.push({
        key,
        error: lastError?.message ?? 'Unknown error',
        attempts: FETCH_RETRY_DELAYS_MS.length,
      });
    });

    await Promise.allSettled(fetchPromises);
    const deadline = Date.now() + EVALUATION_TIMEOUT_MS;

    const results: EvaluationResult[] = [];
    const failureErrors = new Map<string, string>();
    const circuitBreakerSkips = new Set<string>();

    const evaluationPromises = matchingPolicies.map(async (policy) => {
      const evalStart = Date.now();

      await this.postCommitStatus(orgId, repo, sha, {
        state: 'pending',
        context: `TinyOps/${policy.slug}`,
        description: 'Evaluating...',
        target_url: `${appConfig.frontendUrl}/policies/${policy.id}`,
      });

      if (Date.now() > deadline) {
        try {
          const db = getDb();
          await db.insert(policyEvaluations).values({
            orgId,
            policyId: policy.id,
            repo,
            prNumber,
            sha,
            passed: true,
            status: 'timeout', // lint:allow-literal — policy evaluation status, not EXECUTION_STATUS
            enforcementLevel: policy.enforcementLevel as EnforcementLevel,
            conditionResults: [] as unknown as ConditionEvalResult[],
            statusPosted: 'success',
            errorMessage: `Evaluation timed out after ${EVALUATION_TIMEOUT_MS}ms`,
            durationMs: Date.now() - evalStart,
          });
        } catch (insertErr) {
          log.error({ err: insertErr }, 'Failed to insert timeout eval row');
        }
        failureErrors.set(policy.id, `Evaluation timed out after ${EVALUATION_TIMEOUT_MS}ms`);
        this.gapTracker.recordFailure(orgId, policy.id, policy.name, 'timeout');
        try {
          await this.policiesService.incrementErrorCount(policy.id);
        } catch (incErr) {
          log.warn({ err: incErr, policyId: policy.id }, 'Failed to increment error count');
        }
        return this.postTimeoutStatus(orgId, repo, sha, policy.slug, policy.id, policy.enforcementLevel);
      }

      try {
        const circuitOpen = await this.checkCircuitBreaker(policy);
        if (circuitOpen) {
          try {
            const db = getDb();
            await db.insert(policyEvaluations).values({
              orgId,
              policyId: policy.id,
              repo,
              prNumber,
              sha,
              passed: true,
              status: 'circuit_breaker_skip',
              enforcementLevel: policy.enforcementLevel as EnforcementLevel,
              conditionResults: [] as unknown as ConditionEvalResult[],
              statusPosted: 'success',
              errorMessage: 'Skipped — circuit breaker is active',
            });
          } catch (insertErr) {
            log.error({ err: insertErr }, 'Failed to insert circuit breaker skip eval row');
          }
          circuitBreakerSkips.add(policy.id);
          this.gapTracker.recordFailure(orgId, policy.id, policy.name, 'circuit_breaker_skip');
          return this.postCircuitBreakerStatus(orgId, repo, sha, policy.slug, policy.id, policy.enforcementLevel);
        }

        const startTime = Date.now();
        const conditions = this.parseConditions(policy, orgId);
        if (!conditions) {
          const db = getDb();
          await db.insert(policyEvaluations).values({
            orgId,
            policyId: policy.id,
            repo,
            prNumber,
            sha,
            passed: true,
            status: 'validation_error',
            enforcementLevel: policy.enforcementLevel as EnforcementLevel,
            conditionResults: [],
            statusPosted: 'skipped',
            errorMessage: 'Policy condition validation failed — edit and re-save the policy to fix',
            durationMs: Date.now() - evalStart,
          });
          // Preserve disjoint invariant: validation_error increments errorCount only (not evaluationCount).
          // This ensures policy-health.ts error rate math remains correct (see policy-health.ts:61-63).
          await this.policiesService.incrementErrorCount(policy.id);
          await this.checkAndTripCircuitBreaker(policy.id);
          await this.postFailOpenStatus(orgId, repo, sha, policy.slug, policy.id, policy.enforcementLevel);
          return;
        }
        const fetchMetadata = new Map<string, { attempts: number; error: string }>();
        for (const err of dataFetchErrors) {
          fetchMetadata.set(err.key, { attempts: err.attempts ?? 1, error: err.error });
        }

        const { passed, results: conditionResults } = this.conditionService.evaluateGroup(
          conditions,
          dataMap,
          fetchMetadata,
        );

        const failedResults = conditionResults.filter(r => !r.passed);
        const allFailuresAreUnavailable = failedResults.length > 0 && failedResults.every(r => r.dataUnavailable);
        if (!passed && allFailuresAreUnavailable) {
          const inconclusiveMsg = 'One or more condition checks could not be evaluated because the data source was temporarily unavailable. The policy was not enforced for this event.';
          const db = getDb();
          await db
            .insert(policyEvaluations)
            .values({
              orgId,
              policyId: policy.id,
              repo,
              prNumber,
              sha,
              passed: true,
              status: 'inconclusive',
              enforcementLevel: policy.enforcementLevel as EnforcementLevel,
              conditionResults: conditionResults as unknown as ConditionEvalResult[],
              statusPosted: 'skipped',
              errorMessage: inconclusiveMsg,
              durationMs: Date.now() - startTime,
            })
            .returning();

          await this.postCommitStatus(orgId, repo, sha, {
            state: 'success',
            context: `TinyOps/${policy.slug}`,
            description: this.truncateDescription('Inconclusive — data source unavailable, not enforced'),
            target_url: `${appConfig.frontendUrl}/policies/${policy.id}?tab=health`,
          });

          const policyChecks = conditions.conditions.map((c) => `${c.provider}${COMPOSITE_KEY_SEP}${c.check}`);
          const failedForPolicy = dataFetchErrors.filter((e) => policyChecks.includes(e.key));
          results.push({
            policyId: policy.id,
            policySlug: policy.slug,
            passed: true,
            enforcementLevel: policy.enforcementLevel as EnforcementLevel,
            statusPosted: 'skipped',
            conditionResults,
            dataConfidence: {
              total: policyChecks.length,
              available: policyChecks.length - failedForPolicy.length,
              failed: failedForPolicy,
            },
          });

          log.info({ orgId, repo, policySlug: policy.slug, sha }, 'Policy evaluation inconclusive due to unavailable data');
          return;
        }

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
            conditionResults: conditionResults as unknown as ConditionEvalResult[],
            statusPosted: statusState,
            violationMessage,
            durationMs: Date.now() - startTime,
          })
          .returning();

        await this.policiesService.updateStats(policy.id, passed);
        this.gapTracker.recordSuccess(orgId, policy.id);

        const targetUrl = evaluation
          ? `${appConfig.frontendUrl}/violations/${evaluation.id}?policy=${encodeURIComponent(policy.name)}&passed=${evaluation.passed}`
          : undefined;

        await this.postCommitStatus(orgId, repo, sha, {
          state: statusState,
          context: `TinyOps/${policy.slug}`,
          description,
          target_url: targetUrl,
        });

        if (enforcementLevel === ENFORCEMENT_LEVELS.WARN && !passed) {
          await this.postPrComment(orgId, repo, prNumber, policy, conditionResults);
        }

        const policyChecks = conditions.conditions.map((c) => `${c.provider}${COMPOSITE_KEY_SEP}${c.check}`);
        const failedForPolicy = dataFetchErrors.filter((e) => policyChecks.includes(e.key));

        const result: EvaluationResult = {
          policyId: policy.id,
          policySlug: policy.slug,
          passed,
          enforcementLevel,
          statusPosted: statusState,
          conditionResults,
          violationMessage,
          dataConfidence: {
            total: policyChecks.length,
            available: policyChecks.length - failedForPolicy.length,
            failed: failedForPolicy,
          },
        };
        results.push(result);

        if (!passed) {
          await this.checkAndTripCircuitBreaker(policy.id);

          if (enforcementLevel !== ENFORCEMENT_LEVELS.ADVISORY) {
            this.triggerQueue
              .add('policy-violation', {
                type: 'policy_violation',
                orgId,
                policyId: policy.id,
                policyName: policy.name,
                policySlug: policy.slug,
                repo,
                prNumber,
                enforcementLevel,
                violationMessage: violationMessage ?? description,
              }, { attempts: 1, removeOnComplete: { count: 50 } })
              .catch((queueErr) => log.warn({ err: queueErr }, 'Failed to enqueue policy violation notification'));
          }
        }

        const unavailableResults = conditionResults.filter((r) => r.dataUnavailable && !r.dataNotConfigured);
        if (unavailableResults.length > 0) {
          const behavior = conditions.dataUnavailableBehavior ?? 'fail_open';
          const affectedProviders = [...new Set(unavailableResults.map((r) => r.condition.provider))];
          const retryAttempts = Math.max(...unavailableResults.map((r) => r.retryAttempts ?? 1));

          this.triggerQueue
            .add('data-unavailable-warning', {
              type: 'data_unavailable_warning',
              orgId,
              policyId: policy.id,
              policyName: policy.name,
              repo,
              prNumber,
              sha,
              behavior,
              affectedProviders,
              unavailableChecks: unavailableResults.map((r) => `${r.condition.provider}:${r.condition.check}`),
              passed,
              enforcementLevel,
              retryAttempts,
            }, {
              attempts: 2,
              removeOnComplete: { count: 50 },
              jobId: `data-unavail:${affectedProviders.sort().join(',')}:${sha}`,
            })
            .catch((queueErr) => log.warn({ err: queueErr }, 'Failed to enqueue data-unavailable warning'));
        }
      } catch (err) {
        log.error({ policySlug: policy.slug, err }, 'Fail-open for policy');
        try {
          const db = getDb();
          await db.insert(policyEvaluations).values({
            orgId,
            policyId: policy.id,
            repo,
            prNumber,
            sha,
            passed: true,
            status: 'error',
            enforcementLevel: policy.enforcementLevel as EnforcementLevel,
            conditionResults: [] as unknown as ConditionEvalResult[],
            statusPosted: 'success',
            errorMessage: err instanceof Error ? err.message : String(err),
            durationMs: Date.now() - evalStart,
          });
        } catch (insertErr) {
          log.error({ err: insertErr }, 'Failed to insert error eval row');
        }
        failureErrors.set(policy.id, err instanceof Error ? err.message : String(err));
        this.gapTracker.recordFailure(orgId, policy.id, policy.name, 'error');
        try {
          await this.policiesService.incrementErrorCount(policy.id);
          await this.postFailOpenStatus(orgId, repo, sha, policy.slug, policy.id, policy.enforcementLevel);
        } catch (postErr) {
          log.error({ err: postErr, policyId: policy.id }, 'Failed to post fail-open status after error');
        }
      }
    });

    await Promise.allSettled(evaluationPromises);

    const attemptedCount = matchingPolicies.length;
    const succeededCount = results.length;
    const skippedCount = circuitBreakerSkips.size;
    const failedCount = attemptedCount - succeededCount - skippedCount;

    const succeededIds = new Set(results.map((r) => r.policyId));
    const failedPolicies = matchingPolicies.filter(
      (p) => !succeededIds.has(p.id) && !circuitBreakerSkips.has(p.id),
    );
    const failedSlugs = failedPolicies.map((p) => p.slug);

    if (failedCount > 0) {
      log.error(
        { orgId, repo, prNumber, sha, failedCount, attemptedCount, skippedCount, failedSlugs },
        'Partial policy evaluation failure',
      );

      const isCritical = failedCount > (attemptedCount - skippedCount) / 2;
      if (isCritical) {
        log.error(
          { orgId, repo, prNumber, sha, failedCount, attemptedCount, skippedCount, failedSlugs },
          'CRITICAL: Majority of policy evaluations failed — likely systemic issue',
        );
        this.eventEmitter.emit('system.degraded', {
          orgId,
          type: 'policy-enforcement-degraded',
          message: `${failedCount} of ${attemptedCount} policy evaluations failed for ${repo}#${prNumber}`,
        });
      }

      for (const fp of failedPolicies) {
        this.triggerQueue
          .add('policy-eval-failure', {
            type: 'policy_evaluation_failure',
            orgId,
            policyId: fp.id,
            policySlug: fp.slug,
            policyName: fp.name,
            repo,
            prNumber,
            sha,
            errorMessage: sanitizeErrorForNotification(failureErrors.get(fp.id) ?? 'Unknown evaluation error'),
            failedAt: new Date().toISOString(),
            batchFailedCount: failedCount,
            batchAttemptedCount: attemptedCount,
            isCritical,
          }, { attempts: 1, removeOnComplete: { count: 50 } })
          .catch((queueErr) => log.warn({ err: queueErr }, 'Failed to enqueue policy failure notification'));
      }
    }

    return {
      results,
      attempted: attemptedCount,
      succeeded: succeededCount,
      failed: Math.max(failedCount, 0),
      skipped: skippedCount,
      failedPolicySlugs: failedSlugs,
    };
  }

  async dryRunPolicy(
    orgId: string,
    policyId: string,
    limit = 5,
    state: 'open' | 'merged' = 'open',
  ): Promise<DryRunResult> {
    const policy = await this.policiesService.findById(policyId, orgId);
    const conditions = this.parseConditions(policy, orgId);
    if (!conditions) {
      throw new AppException({
        code: 'VALIDATION_FAILED',
        message: `Policy "${policy.name}" has malformed conditions. Edit and re-save the policy to fix.`,
        status: HttpStatus.UNPROCESSABLE_ENTITY,
        details: { policyId: policy.id, recoveryUrl: `/policies/${policy.id}` },
      });
    }
    const repos = (policy.repos as string[]).length > 0
      ? (policy.repos as string[])
      : await this.getOrgRepos(orgId);

    const deadline = Date.now() + 10_000;
    const clampedLimit = Math.min(Math.max(limit, 1), 20);
    const allPrs: Array<{ repo: string; number: number; title: string; sha: string }> = [];

    for (const repo of repos) {
      if (allPrs.length >= clampedLimit) break;
      if (Date.now() > deadline) break;
      try {
        const prs = await this.integrationsService.fetchData(orgId, 'github', 'repo.pull_requests', { repo, state }) as
          Array<{ number: number; title: string; head: { sha: string } }>;
        for (const pr of prs) {
          if (allPrs.length >= clampedLimit) break;
          allPrs.push({ repo, number: pr.number, title: pr.title ?? `#${pr.number}`, sha: pr.head?.sha ?? '' });
        }
      } catch (err) {
        log.warn({ repo, err }, 'Dry-run: failed to fetch PRs for repo');
      }
    }

    const results: DryRunResult['results'] = [];
    let timedOut = false;

    for (const pr of allPrs) {
      if (Date.now() > deadline) { timedOut = true; break; }

      try {
        const uniqueChecks = new Set<string>();
        for (const c of conditions.conditions) {
          uniqueChecks.add(`${c.provider}${COMPOSITE_KEY_SEP}${c.check}`);
        }

        const dataMap = new Map<string, unknown>();
        const failedFetches: Array<{ key: string; error: string }> = [];
        await Promise.allSettled([...uniqueChecks].map(async (key) => {
          const sepIdx = key.indexOf(COMPOSITE_KEY_SEP);
          const provider = key.slice(0, sepIdx);
          const check = key.slice(sepIdx + COMPOSITE_KEY_SEP.length);
          try {
            const data = await withTimeout(
              this.integrationsService.fetchData(orgId, provider, check, { repo: pr.repo, prNumber: pr.number }),
              FETCH_TIMEOUT_MS,
            );
            dataMap.set(key, data);
          } catch (err) {
            dataMap.set(key, null);
            failedFetches.push({ key, error: err instanceof Error ? err.message : 'Fetch failed' });
          }
        }));

        const { passed, results: conditionResults } = this.conditionService.evaluateGroup(conditions, dataMap);
        results.push({
          repo: pr.repo,
          prNumber: pr.number,
          prTitle: pr.title,
          sha: pr.sha,
          passed,
          conditionResults,
          // Hypothetical: true for advisory/warn failures (would block if promoted to Require).
          // Block-level failures are already blocked — nothing hypothetical.
          wouldHaveBlocked: !passed && policy.enforcementLevel !== ENFORCEMENT_LEVELS.BLOCK,
          dataConfidence: {
            total: uniqueChecks.size,
            available: uniqueChecks.size - failedFetches.length,
            failed: failedFetches,
          },
        });
      } catch (err) {
        log.warn({ repo: pr.repo, pr: pr.number, err }, 'Dry-run: evaluation failed for PR');
      }
    }

    const summary = {
      total: results.length,
      passed: results.filter((r) => r.passed).length,
      failed: results.filter((r) => !r.passed).length,
      wouldHaveBlocked: results.filter((r) => r.wouldHaveBlocked).length,
    };

    return { results, summary, ...(timedOut ? { timeout: true } : {}) };
  }

  private async getOrgRepos(orgId: string): Promise<string[]> {
    try {
      const result = await this.integrationsService.listRepos(orgId, 'github', { perPage: 100 }) as unknown as { repos: Array<{ fullName: string }> };
      return result.repos.map((r) => r.fullName);
    } catch {
      return [];
    }
  }

  private determineStatusState(level: EnforcementLevel, passed: boolean): string {
    if (passed) return 'success';
    switch (level) {
      case ENFORCEMENT_LEVELS.ADVISORY:
        return 'success';
      case ENFORCEMENT_LEVELS.WARN:
        return 'success';
      case ENFORCEMENT_LEVELS.BLOCK:
        return 'failure';
      default:
        return 'success';
    }
  }

  private formatDescription(
    _slug: string,
    level: EnforcementLevel,
    passed: boolean,
    results: ConditionEvalResult[],
  ): string {
    const unavailableCount = results.filter((r) => r.dataUnavailable).length;
    const allUnavailable = unavailableCount === results.length && results.length > 0;

    if (allUnavailable && !passed) {
      return this.truncateDescription(
        'Blocked: provider unreachable — click Details to retry or override',
      );
    }

    if (allUnavailable) {
      return this.truncateDescription('Could not evaluate, all data sources unavailable');
    }

    if (!passed && unavailableCount > 0 && level === ENFORCEMENT_LEVELS.ADVISORY) {
      return this.truncateDescription(
        `Observing: ${unavailableCount} check${unavailableCount > 1 ? 's' : ''} blocked (data unavailable) — no action taken in Observe mode`,
      );
    }

    if (!passed && unavailableCount > 0) {
      return this.truncateDescription(
        `Blocked: ${unavailableCount} check${unavailableCount > 1 ? 's' : ''} unreachable — click Details to retry`,
      );
    }

    if (passed && unavailableCount > 0) {
      return this.truncateDescription(
        `Passing (${unavailableCount} check${unavailableCount > 1 ? 's' : ''} skipped, data unavailable)`,
      );
    }

    if (passed) return 'All checks passing';

    const failedResult = results.find((r) => !r.passed);
    if (!failedResult) return 'Policy conditions not met';

    const humanMessage = this.humanizeConditionFailure(
      failedResult.condition,
      failedResult.actualValue,
    );

    switch (level) {
      case ENFORCEMENT_LEVELS.ADVISORY:
        return this.truncateDescription(`Observing: ${humanMessage}`);
      case ENFORCEMENT_LEVELS.WARN:
        return this.truncateDescription(`Warning: ${humanMessage}`);
      case ENFORCEMENT_LEVELS.BLOCK:
        return this.truncateDescription(humanMessage);
      default:
        return this.truncateDescription(humanMessage);
    }
  }

  private truncateDescription(msg: string): string {
    if (msg.length <= 140) return msg;
    return msg.slice(0, 137) + '...';
  }

  private humanizeCheckName(check: string): string {
    const names: Record<string, string> = {
      'pr.lines_changed': 'PR size',
      'pr.files': 'Files changed',
      'pr.age': 'PR age (days)',
      'pr.age_hours': 'PR age (hours)',
      'pr.labels': 'Labels',
      'pr.review_status': 'Review status',
      'pr.reviewers': 'Reviewers',
      'pr.title': 'PR title',
      'pr.body': 'PR description',
      'repo.open_prs': 'Open PRs',
      'repo.open_issues': 'Open issues',
      'billing.mtd': 'Monthly spend',
      'billing.projected': 'Projected spend',
    };
    return names[check] ?? check.replace(/[._]/g, ' ');
  }

  private formatValue(value: unknown): string {
    if (value === null || value === undefined) return 'none';
    if (Array.isArray(value)) return value.length > 3 ? `${value.length} items` : value.join(', ');
    return String(value);
  }

  private humanizeConditionFailure(condition: ConditionConfig, actualValue: unknown): string {
    const checkName = this.humanizeCheckName(condition.check);
    const actual = this.formatValue(actualValue);
    const expected = this.formatValue(condition.value);

    switch (condition.operator) {
      case 'gt':
        return `${checkName} is ${actual} (must be > ${expected})`;
      case 'lt':
        return `${checkName} is ${actual} (limit: ${expected})`;
      case 'gte':
        return `${checkName} is ${actual} (must be >= ${expected})`;
      case 'lte':
        return `${checkName} is ${actual} (max: ${expected})`;
      case 'eq':
        return `${checkName} is ${actual} (expected: ${expected})`;
      case 'contains':
        return `${checkName} missing "${expected}"`;
      case 'not_contains':
        return `${checkName} contains "${expected}"`;
      case 'matches':
        return `${checkName} doesn't match pattern "${expected}"`;
      case 'any_match':
        return `No match for "${expected}" in ${checkName}`;
      case 'none_match':
        return `${checkName} matches "${expected}" (not allowed)`;
      case 'is_empty':
        return `${checkName} is not empty`;
      case 'is_not_empty':
        return `${checkName} is empty`;
      default:
        return `${checkName}: condition not met`;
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
      log.error({ err }, 'Failed to post commit status');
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
      log.warn({ err }, 'Failed to post PR comment');
    }
  }

  private parseConditions(
    policy: { id: string; slug: string; conditions: unknown },
    orgId: string,
  ): PolicyConditionGroup | null {
    const result = policyConditionGroupSchema.safeParse(policy.conditions);
    if (result.success) return result.data;

    log.error(
      { policyId: policy.id, policySlug: policy.slug, orgId, errors: result.error.issues },
      'Policy condition validation failed — data corruption detected',
    );
    return null;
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
        failed: sql<number>`count(*) filter (where ${policyEvaluations.passed} = false OR ${policyEvaluations.status} = 'validation_error')`,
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
      log.warn({ policyId, failed, total }, 'Circuit breaker tripped for policy');
    }
  }

  private async postTimeoutStatus(orgId: string, repo: string, sha: string, slug: string, policyId: string, enforcementLevel: string) {
    const isBlocking = enforcementLevel === ENFORCEMENT_LEVELS.BLOCK;
    const description = isBlocking
      ? 'Timed out — could not verify (admin notified). PR is NOT blocked.'
      : 'Timed out — skipped to keep your PR unblocked';
    await this.postCommitStatus(orgId, repo, sha, {
      state: 'success',
      context: `TinyOps/${slug}`,
      description,
      target_url: `${appConfig.frontendUrl}/policies/${policyId}?tab=health`,
    });
  }

  private async postCircuitBreakerStatus(orgId: string, repo: string, sha: string, slug: string, policyId: string, enforcementLevel: string) {
    const isBlocking = enforcementLevel === ENFORCEMENT_LEVELS.BLOCK;
    const description = isBlocking
      ? 'Temporarily paused — will retry in 30 min (admin notified). PR is NOT blocked.'
      : 'Temporarily paused — will retry automatically in 30 min';
    await this.postCommitStatus(orgId, repo, sha, {
      state: 'success',
      context: `TinyOps/${slug}`,
      description,
      target_url: `${appConfig.frontendUrl}/policies/${policyId}?tab=health`,
    });
  }

  private async postFailOpenStatus(orgId: string, repo: string, sha: string, slug: string, policyId: string, enforcementLevel: string) {
    const isBlocking = enforcementLevel === ENFORCEMENT_LEVELS.BLOCK;
    const description = isBlocking
      ? 'Auto-passed — could not evaluate (admin notified). PR is NOT blocked.'
      : 'Skipped — auto-passed (policy error, admin notified)';
    await this.postCommitStatus(orgId, repo, sha, {
      state: 'success',
      context: `TinyOps/${slug}`,
      description,
      target_url: `${appConfig.frontendUrl}/policies/${policyId}?tab=health`,
    });
  }

  async postEvaluationFailedStatuses(orgId: string, repo: string, sha: string): Promise<void> {
    const matchingPolicies = await this.policiesService.findByOrgAndRepo(orgId, repo);

    const result = await githubBatch({
      items: matchingPolicies,
      concurrency: appConfig.concurrency.githubStatus,
      deadlineMs: appConfig.deadlines.githubStatusMs,
      label: 'postEvaluationFailedStatuses',
      operation: (policy) =>
        this.postCommitStatus(orgId, repo, sha, {
          state: 'error',
          context: `TinyOps/${policy.slug}`,
          description: 'Policy check failed after 3 retries. Click Details for next steps.',
          target_url: `${appConfig.frontendUrl}/policies/${policy.id}`,
        }),
    });

    if (result.failed > 0 || result.rateLimited > 0 || result.abortedByDeadline > 0) {
      log.warn(
        { orgId, repo, sha, ...result },
        'Partial failure posting evaluation-failed commit statuses',
      );
    }

    if (result.posted < matchingPolicies.length && result.posted > 0) {
      const missing = matchingPolicies.length - result.posted;
      await this.postCommitStatus(orgId, repo, sha, {
        state: 'pending',
        context: 'TinyOps/summary',
        description: `${result.posted}/${matchingPolicies.length} policies checked — ${missing} pending (retrying)`,
        target_url: `${appConfig.frontendUrl}/dashboard/operations`,
      }).catch((err) => {
        log.warn({ err, orgId, repo, sha }, 'Failed to post summary commit status');
      });
    }
  }

  async postRetryPendingStatuses(
    orgId: string,
    repo: string,
    sha: string,
    attempt: number,
    maxAttempts: number,
  ): Promise<void> {
    const matchingPolicies = await this.policiesService.findByOrgAndRepo(orgId, repo);

    const result = await githubBatch({
      items: matchingPolicies,
      concurrency: appConfig.concurrency.githubStatus,
      deadlineMs: appConfig.deadlines.githubStatusMs,
      label: 'postRetryPendingStatuses',
      operation: (policy) =>
        this.postCommitStatus(orgId, repo, sha, {
          state: 'pending',
          context: `TinyOps/${policy.slug}`,
          description: `Evaluating (retry ${attempt}/${maxAttempts})...`,
          target_url: `${appConfig.frontendUrl}/policies/${policy.id}`,
        }),
    });

    if (result.rateLimited > 0 || result.abortedByDeadline > 0) {
      log.warn(
        { orgId, repo, sha, ...result },
        'Partial failure posting retry-pending commit statuses',
      );
    }
  }
}

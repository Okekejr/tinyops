import { Injectable } from '@nestjs/common';
import { createHash } from 'crypto';
import { eq, and, gte, lte, desc, asc, inArray, ne, sql } from 'drizzle-orm';
import { getDb, policyEvaluations, policyWebhookDeliveries, policies } from '@tinyops/db';
import type { GapCause, EnforcementGapWindow, GapSummary, GapTimelineResponse, AffectedPR } from '@tinyops/shared';
import { logger as rootLogger } from '../../common/logger';
import { BoundedMap } from '../../common/bounded-map';
import { CACHE_NAMES } from '../../common/cache-names';
import { parallelBatch } from '../../common/utils/parallel-batch';
import { appConfig } from '../../common/app-config';

const log = rootLogger.child({ service: 'EnforcementGapService' });

const WINDOW_PROXIMITY_MS = 5 * 60 * 1000;
const MAX_FAILURES_PER_QUERY = 200;

const FAILURE_STATUSES = ['error', 'timeout', 'circuit_breaker_skip'] as const;

interface WindowsCacheEntry {
  windows: EnforcementGapWindow[];
}

function generateGapId(policyId: string, firstEvaluationId: string): string {
  return createHash('sha256')
    .update(policyId + firstEvaluationId)
    .digest('hex')
    .substring(0, 16);
}

function determineCause(statuses: string[]): GapCause {
  const counts: Record<string, number> = {};
  for (const s of statuses) {
    counts[s] = (counts[s] ?? 0) + 1;
  }

  const majority = Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0];

  switch (majority) {
    case 'circuit_breaker_skip':
      return 'circuit_breaker';
    case 'timeout':
      return 'timeout_cluster';
    case 'error':
    default:
      return 'error_cluster';
  }
}

function generateCauseDetail(cause: GapCause, durationMs: number, failureCount: number): string {
  const minutes = Math.round(durationMs / 60_000);
  const durationText = minutes < 60
    ? `${minutes} minute${minutes !== 1 ? 's' : ''}`
    : `${Math.round(minutes / 60)} hour${Math.round(minutes / 60) !== 1 ? 's' : ''} ${minutes % 60}m`;

  switch (cause) {
    case 'circuit_breaker':
      return `Automatic pause after repeated failures (${durationText})`;
    case 'timeout_cluster':
      return `Checks timed out ${failureCount} times over ${durationText}`;
    case 'error_cluster':
      return `${failureCount} check errors over ${durationText}`;
    case 'api_failure':
      return `GitHub API was unreachable for ${durationText}`;
    case 'policy_paused_by_system':
      return `System paused this policy for ${durationText}`;
  }
}

interface FailureRecord {
  id: string;
  policyId: string;
  repo: string;
  prNumber: number;
  sha: string;
  status: string;
  evaluatedAt: Date;
}

interface WindowGroup {
  policyId: string;
  failures: FailureRecord[];
  startedAt: Date;
  lastFailureAt: Date;
}

@Injectable()
export class EnforcementGapService {
  private readonly cache = new BoundedMap<string, WindowsCacheEntry>({
    maxSize: 52_428_800,
    ttlMs: 60_000,
    mode: 'bytes',
    name: CACHE_NAMES.ENFORCEMENT_GAP,
    estimateBytes: (entry: WindowsCacheEntry) => {
      return entry.windows.reduce((sum, w) => sum + 2048 + w.affectedPRs.length * 300, 0);
    },
  });

  async getGapsForPolicy(
    orgId: string,
    policyId: string,
    from: Date,
    to: Date,
    limit: number,
    offset: number,
  ): Promise<GapTimelineResponse> {
    return this.getAggregateGaps(orgId, from, to, policyId, undefined, limit, offset);
  }

  async getAggregateGaps(
    orgId: string,
    from: Date,
    to: Date,
    policyId?: string,
    cause?: GapCause,
    limit = 20,
    offset = 0,
  ): Promise<GapTimelineResponse> {
    const cacheKey = `${orgId}:${from.toISOString()}:${to.toISOString()}:${policyId ?? ''}`;
    const cached = this.cache.get(cacheKey);

    let windows: EnforcementGapWindow[];
    if (cached) {
      windows = cached.windows;
    } else {
      windows = await this.computeGapWindows(orgId, from, to, policyId);
      this.cache.set(cacheKey, { windows });
    }

    let filteredWindows = windows;
    if (cause) {
      filteredWindows = windows.filter((w) => w.cause === cause);
    }

    const summary = this.computeSummary(filteredWindows);
    const total = filteredWindows.length;
    const paginatedGaps = filteredWindows.slice(offset, offset + limit);

    return {
      gaps: paginatedGaps,
      summary,
      timeRange: { from: from.toISOString(), to: to.toISOString() },
      pagination: { total, limit, offset },
    };
  }

  async getSummary(orgId: string, from: Date, to: Date, policyId?: string): Promise<GapSummary> {
    const response = await this.getAggregateGaps(orgId, from, to, policyId, undefined, 0, 0);
    return response.summary;
  }

  invalidateCache(orgId: string): void {
    this.cache.deleteByPrefix(orgId + ':');
  }

  private async computeGapWindows(
    orgId: string,
    from: Date,
    to: Date,
    policyId?: string,
  ): Promise<EnforcementGapWindow[]> {
    const db = getDb();

    const conditions = [
      eq(policyEvaluations.orgId, orgId),
      inArray(policyEvaluations.status, [...FAILURE_STATUSES]),
      gte(policyEvaluations.evaluatedAt, from),
      lte(policyEvaluations.evaluatedAt, to),
    ];

    if (policyId) {
      conditions.push(eq(policyEvaluations.policyId, policyId));
    }

    const failures = await db
      .select({
        id: policyEvaluations.id,
        policyId: policyEvaluations.policyId,
        repo: policyEvaluations.repo,
        prNumber: policyEvaluations.prNumber,
        sha: policyEvaluations.sha,
        status: policyEvaluations.status,
        evaluatedAt: policyEvaluations.evaluatedAt,
      })
      .from(policyEvaluations)
      .where(and(...conditions))
      .orderBy(asc(policyEvaluations.evaluatedAt))
      .limit(MAX_FAILURES_PER_QUERY);

    if (failures.length === 0) {
      return [];
    }

    const groups = this.groupIntoWindows(failures as FailureRecord[]);
    const policyIds = [...new Set(groups.map((g) => g.policyId))];

    const policyMap = new Map<string, { name: string; slug: string; enforcementLevel: string }>();
    if (policyIds.length > 0) {
      const policyRows = await db
        .select({
          id: policies.id,
          name: policies.name,
          slug: policies.slug,
          enforcementLevel: policies.enforcementLevel,
        })
        .from(policies)
        .where(inArray(policies.id, policyIds));

      for (const p of policyRows) {
        policyMap.set(p.id, { name: p.name, slug: p.slug, enforcementLevel: p.enforcementLevel });
      }
    }

    const gapEndsMap = await this.batchFindGapEnds(orgId, groups);

    const windowResults = await parallelBatch({
      items: groups,
      concurrency: appConfig.concurrency.gapWindows,
      deadlineMs: appConfig.deadlines.gapWindowMs,
      label: 'computeGapWindows',
      operation: async (group) => {
        const policy = policyMap.get(group.policyId);
        if (!policy) return null;

        const gapEndKey = `${group.policyId}:${group.lastFailureAt.toISOString()}`;
        const endedAt = gapEndsMap.get(gapEndKey) ?? null;
        const durationMs = endedAt
          ? endedAt.getTime() - group.startedAt.getTime()
          : Date.now() - group.startedAt.getTime();

        const statuses = group.failures.map((f) => f.status);
        const cause = determineCause(statuses);
        const causeDetail = generateCauseDetail(cause, durationMs, group.failures.length);

        const affectedPRs = await this.findAffectedPRs(
          orgId,
          group.policyId,
          group.startedAt,
          endedAt ?? new Date(),
          group.failures,
        );

        const unresolvedCount = affectedPRs.filter((pr) => !pr.retroChecked).length;

        return {
          id: generateGapId(group.policyId, group.failures[0].id),
          policyId: group.policyId,
          policyName: policy.name,
          policySlug: policy.slug,
          enforcementLevel: policy.enforcementLevel,
          startedAt: group.startedAt.toISOString(),
          endedAt: endedAt?.toISOString() ?? null,
          durationMs,
          cause,
          causeDetail,
          affectedPRs,
          affectedPRCount: affectedPRs.length,
          resolved: endedAt !== null && unresolvedCount === 0,
          evaluationIds: group.failures.map((f) => f.id),
        } as EnforcementGapWindow;
      },
    });

    const windows = windowResults.completed.filter((w): w is EnforcementGapWindow => w !== null);

    if (windowResults.abortedByDeadline > 0) {
      log.warn(
        { orgId, aborted: windowResults.abortedByDeadline, completed: windows.length },
        'Gap window computation hit deadline, partial results returned',
      );
    }

    return windows.sort((a, b) => new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime());
  }

  private groupIntoWindows(failures: FailureRecord[]): WindowGroup[] {
    const groups: WindowGroup[] = [];
    const byPolicy = new Map<string, FailureRecord[]>();

    for (const f of failures) {
      const existing = byPolicy.get(f.policyId) ?? [];
      existing.push(f);
      byPolicy.set(f.policyId, existing);
    }

    for (const [policyId, policyFailures] of byPolicy) {
      let currentGroup: WindowGroup | null = null;

      for (const failure of policyFailures) {
        const failureTime = failure.evaluatedAt;

        if (!currentGroup) {
          currentGroup = {
            policyId,
            failures: [failure],
            startedAt: failureTime,
            lastFailureAt: failureTime,
          };
          continue;
        }

        const gap = failureTime.getTime() - currentGroup.lastFailureAt.getTime();
        if (gap <= WINDOW_PROXIMITY_MS) {
          currentGroup.failures.push(failure);
          currentGroup.lastFailureAt = failureTime;
        } else {
          groups.push(currentGroup);
          currentGroup = {
            policyId,
            failures: [failure],
            startedAt: failureTime,
            lastFailureAt: failureTime,
          };
        }
      }

      if (currentGroup) {
        groups.push(currentGroup);
      }
    }

    return groups;
  }

  private async batchFindGapEnds(
    orgId: string,
    windowGroups: WindowGroup[],
  ): Promise<Map<string, Date | null>> {
    if (windowGroups.length === 0) return new Map();

    const db = getDb();
    const results = new Map<string, Date | null>();
    const policyIds = [...new Set(windowGroups.map((g) => g.policyId))];

    const candidates = await db
      .select({
        policyId: policyEvaluations.policyId,
        evaluatedAt: policyEvaluations.evaluatedAt,
      })
      .from(policyEvaluations)
      .where(
        and(
          eq(policyEvaluations.orgId, orgId),
          eq(policyEvaluations.status, 'evaluated'),
          inArray(policyEvaluations.policyId, policyIds),
          gte(
            policyEvaluations.evaluatedAt,
            new Date(Math.min(...windowGroups.map((g) => g.lastFailureAt.getTime()))),
          ),
        ),
      )
      .orderBy(asc(policyEvaluations.evaluatedAt))
      .limit(1000);

    for (const group of windowGroups) {
      const key = `${group.policyId}:${group.lastFailureAt.toISOString()}`;
      const match = candidates.find(
        (c) =>
          c.policyId === group.policyId &&
          c.evaluatedAt != null &&
          c.evaluatedAt >= group.lastFailureAt,
      );
      results.set(key, match?.evaluatedAt ?? null);
    }

    return results;
  }

  private async findAffectedPRs(
    orgId: string,
    policyId: string,
    startedAt: Date,
    endedAt: Date,
    windowFailures: FailureRecord[],
  ): Promise<AffectedPR[]> {
    const db = getDb();

    const deliveries = await db
      .select({
        repo: policyWebhookDeliveries.repo,
        prNumber: policyWebhookDeliveries.prNumber,
        receivedAt: policyWebhookDeliveries.receivedAt,
        evalStatus: policyWebhookDeliveries.evalStatus,
      })
      .from(policyWebhookDeliveries)
      .where(
        and(
          eq(policyWebhookDeliveries.orgId, orgId),
          gte(policyWebhookDeliveries.receivedAt, startedAt),
          lte(policyWebhookDeliveries.receivedAt, endedAt),
          ne(policyWebhookDeliveries.evalStatus, 'evaluated'),
        ),
      )
      .orderBy(asc(policyWebhookDeliveries.receivedAt))
      .limit(1000);

    if (deliveries.length === 0) return [];

    const failuresByPr = new Map<string, FailureRecord>();
    for (const f of windowFailures) {
      const key = `${f.repo}:${f.prNumber}`;
      if (!failuresByPr.has(key)) {
        failuresByPr.set(key, f);
      }
    }

    const uniqueDeliveries: Array<{ repo: string; prNumber: number; sha: string; receivedAt: Date }> = [];
    const seen = new Set<string>();

    for (const d of deliveries) {
      if (!d.repo || d.prNumber == null) continue;
      const key = `${d.repo}:${d.prNumber}`;
      if (seen.has(key)) continue;
      seen.add(key);

      const relatedEval = failuresByPr.get(key);
      uniqueDeliveries.push({
        repo: d.repo,
        prNumber: d.prNumber,
        sha: relatedEval?.sha ?? '',
        receivedAt: d.receivedAt,
      });
    }

    const deliveryTuples = uniqueDeliveries.filter((d) => d.sha !== '');

    const retroMap = new Map<string, Date>();
    if (deliveryTuples.length > 0 && endedAt) {
      const retroChecks = await db
        .select({
          repo: policyEvaluations.repo,
          prNumber: policyEvaluations.prNumber,
          sha: policyEvaluations.sha,
          evaluatedAt: policyEvaluations.evaluatedAt,
        })
        .from(policyEvaluations)
        .where(
          and(
            eq(policyEvaluations.orgId, orgId),
            eq(policyEvaluations.policyId, policyId),
            eq(policyEvaluations.status, 'evaluated'),
            gte(policyEvaluations.evaluatedAt, endedAt),
            sql`(${policyEvaluations.repo}, ${policyEvaluations.prNumber}, ${policyEvaluations.sha}) IN (${sql.join(
              deliveryTuples.map((d) => sql`(${d.repo}, ${d.prNumber}, ${d.sha})`),
              sql`, `,
            )})`,
          ),
        )
        .orderBy(asc(policyEvaluations.evaluatedAt))
        .limit(1000);

      for (const rc of retroChecks) {
        if (!rc.evaluatedAt) continue;
        const key = `${rc.repo}:${rc.prNumber}:${rc.sha}`;
        if (!retroMap.has(key)) {
          retroMap.set(key, rc.evaluatedAt);
        }
      }
    }

    const affectedPRs: AffectedPR[] = [];
    for (const d of uniqueDeliveries) {
      const retroKey = `${d.repo}:${d.prNumber}:${d.sha}`;
      const retroDate = retroMap.get(retroKey);

      affectedPRs.push({
        repo: d.repo,
        prNumber: d.prNumber,
        sha: d.sha,
        receivedAt: d.receivedAt.toISOString(),
        prUrl: `https://github.com/${d.repo}/pull/${d.prNumber}`,
        retroChecked: !!retroDate,
        retroCheckedAt: retroDate?.toISOString() ?? null,
        prTitle: null,
        mergedAt: null,
        mergedBy: null,
        additions: null,
        deletions: null,
        commitCount: null,
      });
    }

    return affectedPRs;
  }

  private computeSummary(windows: EnforcementGapWindow[]): GapSummary {
    if (windows.length === 0) {
      return {
        totalGaps: 0,
        totalGapDurationMs: 0,
        totalAffectedPRs: 0,
        unresolvedPRs: 0,
        longestGap: null,
        policiesAffected: 0,
      };
    }

    let totalDuration = 0;
    let totalPRs = 0;
    let unresolvedPRs = 0;
    let longestWindow: EnforcementGapWindow | null = null;
    const policySet = new Set<string>();

    for (const w of windows) {
      totalDuration += w.durationMs;
      totalPRs += w.affectedPRCount;
      unresolvedPRs += w.affectedPRs.filter((pr) => !pr.retroChecked).length;
      policySet.add(w.policyId);

      if (!longestWindow || w.durationMs > longestWindow.durationMs) {
        longestWindow = w;
      }
    }

    return {
      totalGaps: windows.length,
      totalGapDurationMs: totalDuration,
      totalAffectedPRs: totalPRs,
      unresolvedPRs,
      longestGap: longestWindow
        ? {
            durationMs: longestWindow.durationMs,
            policyName: longestWindow.policyName,
            startedAt: longestWindow.startedAt,
          }
        : null,
      policiesAffected: policySet.size,
    };
  }
}

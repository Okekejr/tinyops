import { Logger } from '@nestjs/common';
import { IntegrationsService } from '../../integrations/integrations.service';
import { computeConfidence, confidenceTierLabel } from './confidence';
import type { AnalyzerResult, AnalyzerContext } from './types';

interface PullRequest {
  number: number;
  title: string;
  author: string;
  age: number;
  linesChanged: number | null;
  url: string;
  createdAt: string;
}

export class GitHubAnalyzer {
  private readonly logger = new Logger(GitHubAnalyzer.name);

  constructor(private readonly integrationsService: IntegrationsService) {}

  async analyze(orgId: string, ctx: AnalyzerContext): Promise<AnalyzerResult[]> {
    const results: AnalyzerResult[] = [];

    for (const repo of ctx.repos) {
      try {
        const repoResults = await this.analyzeRepo(orgId, repo);
        results.push(...repoResults);
      } catch (err) {
        this.logger.debug(`Skipping repo ${repo.fullName}: ${(err as Error).message}`);
      }
    }

    return results;
  }

  private async analyzeRepo(
    orgId: string,
    repo: { fullName: string; name: string; defaultBranch: string },
  ): Promise<AnalyzerResult[]> {
    const results: AnalyzerResult[] = [];

    const [openPrs, mergedPrs] = await Promise.allSettled([
      this.integrationsService.fetchData(orgId, 'github', 'repo.pull_requests', { repo: repo.fullName }) as Promise<PullRequest[]>,
      this.integrationsService.fetchData(orgId, 'github', 'repo.pull_requests', { repo: repo.fullName, state: 'merged' }) as Promise<PullRequest[]>,
    ]);

    const open = openPrs.status === 'fulfilled' ? openPrs.value : null;
    const merged = mergedPrs.status === 'fulfilled' ? mergedPrs.value : null;

    if (open && Array.isArray(open)) {
      const stalePrs = open.filter((pr) => pr.age > 7);
      if (open.length >= 1) {
        const confidence = computeConfidence(stalePrs.length, open.length);
        if (stalePrs.length > 0 && confidence >= 15) {
          results.push({
            source: 'github',
            category: 'problem',
            title: `${stalePrs.length} of ${open.length} open PRs are stale (>7 days)`,
            description: null,
            reason: `Stale PRs slow down delivery and create merge conflicts. ${stalePrs.length} PRs in ${repo.name} have been open for over a week.`,
            confidence,
            confidenceReason: confidenceTierLabel(confidence),
            dataPoints: { stalePrCount: stalePrs.length, totalOpen: open.length, repo: repo.fullName },
            evidence: {
              metric: 'stale_pr_count',
              value: stalePrs.length,
              total: open.length,
              timeframe: 'current',
              scannedAt: new Date().toISOString(),
              sourceUrl: `https://github.com/${repo.fullName}/pulls`,
            },
            suggestedRule: {
              name: `Alert on stale PRs in ${repo.name}`,
              triggerType: 'schedule',
              triggerConfig: { interval: '1d' },
              conditionConfig: { check: 'pr.age', operator: 'gt', value: 7 },
              actionConfig: { type: 'notify', channel: 'in_app' },
              targetRepos: [repo.fullName],
              defaultMode: 'shadow',
            },
            deduplicationKey: `github:stale_prs:${repo.fullName}`,
          });
        }
      }

      const largePrs = open.filter((pr) => (pr.linesChanged ?? 0) > 500);
      if (open.length >= 3) {
        const confidence = computeConfidence(largePrs.length, open.length);
        if (largePrs.length > 0 && confidence >= 15) {
          results.push({
            source: 'github',
            category: 'optimization',
            title: `${largePrs.length} of ${open.length} PRs have 500+ lines changed`,
            description: null,
            reason: `Large PRs are harder to review and more likely to introduce bugs. Consider breaking them into smaller, focused changes.`,
            confidence,
            confidenceReason: confidenceTierLabel(confidence),
            dataPoints: { largePrCount: largePrs.length, totalOpen: open.length, repo: repo.fullName },
            evidence: {
              metric: 'large_pr_count',
              value: largePrs.length,
              total: open.length,
              timeframe: 'current',
              scannedAt: new Date().toISOString(),
              sourceUrl: `https://github.com/${repo.fullName}/pulls`,
            },
            suggestedRule: {
              name: `Flag large PRs in ${repo.name}`,
              triggerType: 'webhook',
              triggerConfig: { event: 'pull_request.opened' },
              conditionConfig: { check: 'pr.lines_changed', operator: 'gt', value: 500 },
              actionConfig: { type: 'notify', channel: 'in_app' },
              targetRepos: [repo.fullName],
              defaultMode: 'shadow',
            },
            deduplicationKey: `github:large_prs:${repo.fullName}`,
          });
        }
      }
    }

    if (merged && Array.isArray(merged)) {
      const withoutReview = await this.checkMergedWithoutReview(orgId, repo.fullName, merged);
      if (withoutReview !== null && merged.length >= 3) {
        const confidence = computeConfidence(withoutReview.count, merged.length);
        if (withoutReview.count > 0 && confidence >= 15) {
          results.push({
            source: 'github',
            category: 'problem',
            title: `${withoutReview.count} of ${merged.length} PRs merged without reviews this week`,
            description: null,
            reason: `Merging without code review increases the risk of bugs and knowledge silos. Teams with 5+ contributors typically require reviews on 90%+ of merges.`,
            confidence,
            confidenceReason: confidenceTierLabel(confidence),
            dataPoints: { unreviewed: withoutReview.count, totalMerged: merged.length, repo: repo.fullName },
            evidence: {
              metric: 'merge_without_review',
              value: withoutReview.count,
              total: merged.length,
              timeframe: '7d',
              scannedAt: new Date().toISOString(),
              sourceUrl: `https://github.com/${repo.fullName}/pulls?q=is%3Amerged`,
            },
            suggestedRule: {
              name: `Require reviews before merge in ${repo.name}`,
              triggerType: 'webhook',
              triggerConfig: { event: 'pull_request.closed' },
              conditionConfig: { check: 'pr.review_status', operator: 'eq', value: 'pending' },
              actionConfig: { type: 'notify', channel: 'in_app' },
              targetRepos: [repo.fullName],
              defaultMode: 'shadow',
            },
            deduplicationKey: `github:merge_without_review:${repo.fullName}`,
          });
        }
      }
    }

    const ciResult = await this.checkCiHealth(orgId, repo.fullName);
    if (ciResult !== null) {
      const { failureRate, totalRuns } = ciResult;
      if (totalRuns >= 5 && failureRate > 0.2) {
        const confidence = computeConfidence(Math.round(failureRate * totalRuns), totalRuns);
        if (confidence >= 15) {
          results.push({
            source: 'github',
            category: 'problem',
            title: `CI failure rate is ${Math.round(failureRate * 100)}% in ${repo.name}`,
            description: null,
            reason: `A high CI failure rate slows down development and erodes trust in automated checks.`,
            confidence,
            confidenceReason: confidenceTierLabel(confidence),
            dataPoints: { failureRate, totalRuns, repo: repo.fullName },
            evidence: {
              metric: 'ci_failure_rate',
              value: { failureRate, totalRuns },
              total: totalRuns,
              timeframe: 'recent',
              scannedAt: new Date().toISOString(),
              sourceUrl: `https://github.com/${repo.fullName}/actions`,
            },
            suggestedRule: {
              name: `Alert on CI failures in ${repo.name}`,
              triggerType: 'webhook',
              triggerConfig: { event: 'workflow_run.completed' },
              conditionConfig: { check: 'actions.status', operator: 'eq', value: 'failure' },
              actionConfig: { type: 'notify', channel: 'in_app' },
              targetRepos: [repo.fullName],
              defaultMode: 'shadow',
            },
            deduplicationKey: `github:ci_failures:${repo.fullName}`,
          });
        }
      }
    }

    return results;
  }

  private async checkMergedWithoutReview(
    orgId: string,
    repoFullName: string,
    mergedPrs: PullRequest[],
  ): Promise<{ count: number } | null> {
    try {
      const batch = mergedPrs.slice(0, 20);
      const results = await Promise.allSettled(
        batch.map((pr) =>
          this.integrationsService.fetchData(
            orgId, 'github', 'pr.review_status',
            { repo: repoFullName, prNumber: pr.number },
          ),
        ),
      );
      const unreviewedCount = results.filter(
        (r) => r.status === 'fulfilled' && r.value === 'pending',
      ).length;
      return { count: unreviewedCount };
    } catch {
      return null;
    }
  }

  private async checkCiHealth(orgId: string, repoFullName: string): Promise<{ failureRate: number; totalRuns: number } | null> {
    try {
      const runs = await this.integrationsService.fetchData(
        orgId, 'github', 'actions.recent_runs',
        { repo: repoFullName },
      ) as { conclusion: string }[] | null;

      if (!runs || !Array.isArray(runs) || runs.length === 0) return null;

      const failures = runs.filter((r) => r.conclusion === 'failure').length;
      return { failureRate: failures / runs.length, totalRuns: runs.length };
    } catch {
      return null;
    }
  }
}

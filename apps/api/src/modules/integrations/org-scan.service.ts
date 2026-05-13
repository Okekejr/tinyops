import { Injectable, Inject, OnModuleDestroy } from '@nestjs/common';
import type IORedis from 'ioredis';
import type { OrgScanResult, OrgScanFinding, PolicySuggestion, GitHubRepo, ScanPhase, ScanStatusResponse } from '@tinyops/shared';
import { IntegrationsService } from './integrations.service';
import { HttpError } from './base.provider';
import type { GitHubProvider } from './providers/github.provider';
import { RedisStateStore } from '../../common/redis-state-store';
import { logger } from '../../common/logger';
import { TIMEOUTS, BATCH_SIZES } from '../../common/queue-config';
import { checkTimeoutWarning } from '../../common/timeout-warning';

const log = logger.child({ service: 'OrgScanService' });

interface CacheEntry {
  result: OrgScanResult;
  expiresAt: number;
}

interface OrgScanState {
  scanId: string;
  status: 'running' | 'completed' | 'failed';
  phase: ScanPhase;
  progress: { total: number; scanned: number; currentRepo: string; recentRepos: string[] } | null;
  result?: OrgScanResult;
  error?: string;
  completedAt?: number;
  startedAt?: number;
}

type ActiveScanPhase = Exclude<ScanPhase, 'complete' | 'failed'>;

@Injectable()
export class OrgScanService implements OnModuleDestroy {
  private static readonly PROGRESS_FLUSH_MS = TIMEOUTS.SCAN_PROGRESS_FLUSH_MS;
  private static readonly HARD_SCAN_TIMEOUT = TIMEOUTS.SCAN_HARD_TIMEOUT_MS;
  private static readonly ZOMBIE_CLEANUP_MS = TIMEOUTS.SCAN_ZOMBIE_CLEANUP_MS;
  private readonly scanResultCache: RedisStateStore<CacheEntry>;
  private readonly scanState: RedisStateStore<OrgScanState>;
  private inProgress = new Map<string, { phase: ActiveScanPhase; progress: OrgScanState['progress'] }>();
  private scanStartTimes = new Map<string, number>();
  private cancelledScans = new Set<string>();
  private cleanupIntervalHandle?: ReturnType<typeof setInterval>;

  async getScanState(orgId: string): Promise<ScanStatusResponse> {
    const state = await this.scanState.get(orgId);
    if (state) {
      return {
        scanId: state.scanId,
        status: state.status,
        phase: state.phase,
        progress: state.progress,
        result: state.result,
        error: state.error,
      };
    }

    const activeState = this.inProgress.get(orgId);
    if (activeState) {
      const startedAt = this.scanStartTimes.get(orgId);
      if (startedAt && Date.now() - startedAt > OrgScanService.ZOMBIE_CLEANUP_MS) {
        this.inProgress.delete(orgId);
        this.scanStartTimes.delete(orgId);
        return {
          scanId: orgId,
          status: 'failed',
          phase: 'failed',
          progress: activeState.progress,
          error: 'Scan timed out. You can start a new scan.',
        };
      }
      return {
        scanId: orgId,
        status: 'running',
        phase: activeState.phase,
        progress: activeState.progress,
      };
    }

    const cached = await this.scanResultCache.get(orgId);
    if (cached && Date.now() < cached.expiresAt) {
      return {
        scanId: orgId,
        status: 'completed',
        phase: 'complete',
        progress: {
          total: cached.result.summary.totalRepos,
          scanned: cached.result.summary.reposScanned,
          currentRepo: '',
          recentRepos: [],
        },
        result: { ...cached.result, cachedAt: new Date(cached.expiresAt - 10 * 60 * 1000).toISOString() },
      };
    }

    return { scanId: '', status: 'not_found' as const, phase: 'connecting' as const, progress: null };
  }

  async invalidateCache(orgId: string): Promise<void> {
    await this.scanResultCache.delete(orgId);
  }

  async getLastScanTime(orgId: string): Promise<{ lastScanAt: string | null; repoCount: number }> {
    const cached = await this.scanResultCache.get(orgId);
    if (cached) {
      return {
        lastScanAt: new Date(cached.expiresAt - 10 * 60 * 1000).toISOString(),
        repoCount: cached.result.summary.totalRepos,
      };
    }
    return { lastScanAt: null, repoCount: 0 };
  }

  constructor(
    @Inject('REDIS') private readonly redis: IORedis | null,
    private readonly integrationsService: IntegrationsService,
  ) {
    this.scanResultCache = new RedisStateStore<CacheEntry>(redis, 'org-scan-cache', 600);
    this.scanState = new RedisStateStore<OrgScanState>(redis, 'org-scan-state', 300);
    this.startCleanupInterval();
  }

  private startCleanupInterval(): void {
    this.cleanupIntervalHandle = setInterval(() => {
      try {
        const now = Date.now();
        for (const [orgId, startedAt] of this.scanStartTimes) {
          if (now - startedAt > OrgScanService.ZOMBIE_CLEANUP_MS) {
            this.inProgress.delete(orgId);
            this.scanStartTimes.delete(orgId);
            log.error({ orgId, elapsed: now - startedAt }, 'Cleaned up zombie scan entry');
          }
        }
      } catch (err) {
        log.error({ err: String(err) }, 'Cleanup interval encountered an error');
      }
    }, 60_000);
  }

  private updateScanState(orgId: string, state: OrgScanState): Promise<void> {
    if (this.inProgress.has(orgId) && state.phase !== 'complete' && state.phase !== 'failed') {
      this.inProgress.set(orgId, { phase: state.phase, progress: state.progress });
    }
    return this.scanState.set(orgId, state);
  }

  onModuleDestroy(): void {
    if (this.cleanupIntervalHandle) clearInterval(this.cleanupIntervalHandle);
    this.scanResultCache.clear();
    this.scanState.clear();
    this.inProgress.clear();
  }

  async cancelScan(orgId: string): Promise<{ cancelled: boolean; forced: boolean }> {
    if (!this.inProgress.has(orgId)) {
      return { cancelled: false, forced: false };
    }

    const startedAt = this.scanStartTimes.get(orgId);
    const isZombie = startedAt && Date.now() - startedAt > OrgScanService.ZOMBIE_CLEANUP_MS;

    if (isZombie) {
      this.inProgress.delete(orgId);
      this.scanStartTimes.delete(orgId);
      await this.scanState.set(orgId, {
        scanId: orgId,
        status: 'failed',
        phase: 'failed',
        progress: null,
        error: 'Scan was stuck and has been cancelled. You can start a new scan.',
        completedAt: Date.now(),
      });
      return { cancelled: true, forced: true };
    }

    this.cancelledScans.add(orgId);
    return { cancelled: true, forced: false };
  }

  async startScan(orgId: string): Promise<{ scanId: string; status: 'running' | 'completed' | 'cached' }> {
    const cached = await this.scanResultCache.get(orgId);
    if (cached && Date.now() < cached.expiresAt) {
      return { scanId: orgId, status: 'cached' };
    }

    if (this.inProgress.has(orgId)) {
      return { scanId: orgId, status: 'running' };
    }

    this.inProgress.set(orgId, { phase: 'connecting', progress: null });
    this.scanStartTimes.set(orgId, Date.now());
    await this.updateScanState(orgId, {
      scanId: orgId,
      status: 'running',
      phase: 'connecting',
      progress: null,
      startedAt: Date.now(),
    });

    let hardTimeoutTimer: ReturnType<typeof setTimeout> | undefined;
    const scanPromise = this.executeScan(orgId);
    const timeoutPromise = new Promise<never>((_, reject) => {
      hardTimeoutTimer = setTimeout(
        () => reject(new Error('Scan hard timeout exceeded')),
        OrgScanService.HARD_SCAN_TIMEOUT,
      );
    });

    Promise.race([scanPromise, timeoutPromise])
      .then(async (result) => {
        await this.scanResultCache.set(orgId, { result, expiresAt: Date.now() + 10 * 60 * 1000 });
        await this.scanState.set(orgId, {
          scanId: orgId,
          status: 'completed',
          phase: 'complete',
          progress: null,
          result,
          completedAt: Date.now(),
        });
      })
      .catch(async (err) => {
        await this.scanState.set(orgId, {
          scanId: orgId,
          status: 'failed',
          phase: 'failed',
          progress: null,
          error: err.message ?? 'Scan failed',
          completedAt: Date.now(),
        });
      })
      .finally(() => {
        clearTimeout(hardTimeoutTimer);
        this.inProgress.delete(orgId);
        this.scanStartTimes.delete(orgId);
        this.cancelledScans.delete(orgId);
      });

    return { scanId: orgId, status: 'running' };
  }

  private async executeScan(orgId: string): Promise<OrgScanResult> {
    const creds = await this.integrationsService.getCredentials(orgId, 'github');

    const provider = this.integrationsService.getProvider('github') as GitHubProvider;
    const findings: OrgScanFinding[] = [];
    let partial = false;
    let partialReason: string | undefined;

    if (!creds.token) {
      throw new Error('Invalid GitHub credentials — token is missing');
    }

    await this.updateScanState(orgId, {
      scanId: orgId,
      status: 'running',
      phase: 'discovering',
      progress: { total: 0, scanned: 0, currentRepo: '', recentRepos: [] },
    });

    let allRepos: GitHubRepo[] = [];
    let page = 1;
    while (allRepos.length < 100) {
      const { repos, hasMore } = await provider.listRepos(creds, { page, perPage: 100 });
      allRepos = allRepos.concat(repos);
      await this.updateScanState(orgId, {
        scanId: orgId,
        status: 'running',
        phase: 'discovering',
        progress: { total: allRepos.length, scanned: 0, currentRepo: '', recentRepos: [] },
      });
      if (!hasMore || allRepos.length >= 100) break;
      page++;
    }
    allRepos = allRepos.slice(0, 100);

    await this.updateScanState(orgId, {
      scanId: orgId,
      status: 'running',
      phase: 'scanning',
      progress: { total: allRepos.length, scanned: 0, currentRepo: '', recentRepos: [] },
    });

    if (allRepos.length === 0) {
      return {
        findings: [],
        suggestions: [],
        summary: { totalRepos: 0, reposScanned: 0, unprotectedRepos: 0, issuesFound: 0 },
        partial: false,
      };
    }

    const scanStart = Date.now();
    const SCAN_TIMEOUT = TIMEOUTS.SCAN_PER_PHASE_MS;
    let reposScanned = 0;
    let currentRepo = '';
    const recentRepos: string[] = [];
    let lastFlushAt = 0;
    let unprotectedCount = 0;
    let findingCounter = 0;
    const reposWithCodeowners: string[] = [];
    const reposWithoutProtection: string[] = [];
    const reposWithoutReviews: string[] = [];
    const reposWithoutStatusChecks: string[] = [];

    const flushProgress = () => {
      const now = Date.now();
      if (now - lastFlushAt >= OrgScanService.PROGRESS_FLUSH_MS) {
        lastFlushAt = now;
        checkTimeoutWarning('org-scan', now - scanStart, SCAN_TIMEOUT, { orgId, reposScanned });
        this.updateScanState(orgId, {
          scanId: orgId,
          status: 'running',
          phase: 'scanning',
          progress: { total: allRepos.length, scanned: reposScanned, currentRepo, recentRepos: [...recentRepos] },
        });
      }
    };

    let apiCallCount = 0;
    const API_CALL_BUDGET = BATCH_SIZES.SCAN_API_CALL_BUDGET;
    const reposWithCI: Array<{ repo: string; checks: string[] }> = [];

    const semaphore = { active: 0, maxConcurrency: BATCH_SIZES.SCAN_MAX_CONCURRENCY };
    const SLOT_TIMEOUT = TIMEOUTS.SCAN_SLOT_ACQUISITION_MS;

    const waitForSlot = () =>
      new Promise<void>((resolve, reject) => {
        const start = Date.now();
        const check = () => {
          if (semaphore.active < semaphore.maxConcurrency) {
            semaphore.active++;
            resolve();
          } else if (Date.now() - start > SLOT_TIMEOUT) {
            reject(new Error('Slot acquisition timeout'));
          } else {
            setTimeout(check, 50);
          }
        };
        check();
      });

    const releaseSlot = () => {
      semaphore.active--;
    };

    const scanRepo = async (repo: GitHubRepo) => {
      if (Date.now() - scanStart > SCAN_TIMEOUT) {
        partial = true;
        partialReason = `Scan timed out after scanning ${reposScanned} of ${allRepos.length} repos.`;
        return;
      }

      if (this.cancelledScans.has(orgId)) {
        partial = true;
        partialReason = `Scan cancelled. ${reposScanned} of ${allRepos.length} repos completed.`;
        return;
      }

      const repoName = repo.fullName;
      currentRepo = repoName;
      recentRepos.push(repoName);
      if (recentRepos.length > 20) recentRepos.shift();
      flushProgress();
      const branch = repo.defaultBranch ?? 'main';
      const headers = {
        Authorization: `token ${creds.token}`,
        Accept: 'application/vnd.github.v3+json',
        'User-Agent': 'TinyOps/1.0',
      };

      let slotAcquired = false;
      try {
        await waitForSlot();
        slotAcquired = true;
      } catch {
        partial = true;
        partialReason = `Some repositories could not be scanned in time. ${reposScanned} of ${allRepos.length} completed successfully.`;
        return;
      }

      try {
        if (this.cancelledScans.has(orgId)) {
          partial = true;
          partialReason = `Scan cancelled. ${reposScanned} of ${allRepos.length} repos completed.`;
          return;
        }
        // Check branch protection
        try {
          const protection = await fetchJson(
            `https://api.github.com/repos/${repoName}/branches/${branch}/protection`,
            headers,
          );

          const hasReviews = !!(protection as Record<string, unknown>).required_pull_request_reviews;
          const hasStatusChecks = !!(protection as Record<string, unknown>).required_status_checks;

          if (!hasReviews) {
            reposWithoutReviews.push(repoName);
            findings.push({
              id: `f-${++findingCounter}`,
              severity: 'warning',
              category: 'branch-protection',
              title: `No required reviews on ${repo.name}`,
              detail: `Branch protection exists on ${branch} but reviews are not required.`,
              repo: repoName,
              repoUrl: `https://github.com/${repoName}`,
            });
          }

          if (!hasStatusChecks) {
            reposWithoutStatusChecks.push(repoName);
            findings.push({
              id: `f-${++findingCounter}`,
              severity: 'warning',
              category: 'branch-protection',
              title: `No required status checks on ${repo.name}`,
              detail: `Branch protection exists on ${branch} but CI checks are not required.`,
              repo: repoName,
              repoUrl: `https://github.com/${repoName}`,
            });
          }
        } catch (e) {
          if (e instanceof HttpError) {
            if (e.status === 401) {
              partial = true;
              partialReason = 'GitHub token expired or revoked. Please reconnect.';
              return;
            }
            if (e.status === 429) {
              partial = true;
              partialReason = `GitHub rate limit reached after scanning ${reposScanned} of ${allRepos.length} repos. Try again in a few minutes.`;
              return;
            }
            if (e.status === 403) {
              findings.push({
                id: `f-${++findingCounter}`,
                severity: 'info',
                category: 'branch-protection',
                title: `Could not check ${repo.name}`,
                detail: 'Admin access required to read branch protection rules.',
                repo: repoName,
                repoUrl: `https://github.com/${repoName}`,
              });
            } else if (e.status === 404) {
              unprotectedCount++;
              reposWithoutProtection.push(repoName);
              findings.push({
                id: `f-${++findingCounter}`,
                severity: 'critical',
                category: 'branch-protection',
                title: `No branch protection on ${repo.name}`,
                detail: `The ${branch} branch has no protection rules. Any push is allowed.`,
                repo: repoName,
                repoUrl: `https://github.com/${repoName}`,
              });
            }
          }
        }
        apiCallCount++;

        // Check CODEOWNERS
        if (!partial) {
          const codeownersFound = await checkCodeowners(repoName, headers);
          if (codeownersFound) {
            reposWithCodeowners.push(repoName);
            findings.push({
              id: `f-${++findingCounter}`,
              severity: 'info',
              category: 'codeowners',
              title: `CODEOWNERS found in ${repo.name}`,
              detail: 'Path-based review routing can be enforced as a policy.',
              repo: repoName,
              repoUrl: `https://github.com/${repoName}`,
            });
          }
        }
        apiCallCount += 2;

        // Check for CI workflows
        if (!partial && apiCallCount < API_CALL_BUDGET) {
          apiCallCount++;
          const ciResult = await checkCIWorkflows(repoName, headers);
          if (ciResult.found) {
            reposWithCI.push({ repo: repoName, checks: ciResult.checks });
            findings.push({
              id: `f-${++findingCounter}`,
              severity: 'info',
              category: 'ci-workflow',
              title: `CI workflows found in ${repo.name}`,
              detail: `Detected: ${ciResult.checks.join(', ')}. TinyOps can complement these with policy enforcement.`,
              repo: repoName,
              repoUrl: `https://github.com/${repoName}`,
            });
          }
        }

        reposScanned++;
        flushProgress();
      } finally {
        if (slotAcquired) {
          releaseSlot();
        }
      }
    };

    const batchSize = 5;
    for (let i = 0; i < allRepos.length; i += batchSize) {
      if (partial) break;
      const batch = allRepos.slice(i, i + batchSize);
      await Promise.allSettled(batch.map(scanRepo));
    }

    await this.updateScanState(orgId, {
      scanId: orgId,
      status: 'running',
      phase: 'scanning',
      progress: { total: allRepos.length, scanned: reposScanned, currentRepo, recentRepos: [...recentRepos] },
    });

    await this.updateScanState(orgId, {
      scanId: orgId,
      status: 'running',
      phase: 'analyzing',
      progress: { total: allRepos.length, scanned: reposScanned, currentRepo, recentRepos: [...recentRepos] },
    });

    const suggestions = this.generateSuggestions(
      reposWithoutProtection,
      reposWithoutReviews,
      reposWithoutStatusChecks,
      reposWithCodeowners,
      allRepos.map((r) => r.fullName),
      reposWithCI,
    );

    return {
      findings,
      suggestions,
      summary: {
        totalRepos: allRepos.length,
        reposScanned,
        unprotectedRepos: unprotectedCount,
        issuesFound: findings.filter((f) => f.severity !== 'info').length,
      },
      partial,
      partialReason,
    };
  }

  async checkScanPermissions(orgId: string): Promise<{ canScan: boolean; scopeIssue?: string; adminIssue?: boolean }> {
    let creds: Record<string, unknown>;
    try {
      creds = await this.integrationsService.getCredentials(orgId, 'github');
    } catch {
      return { canScan: false, scopeIssue: 'GitHub is not connected' };
    }

    if (!creds.token) {
      return { canScan: false, scopeIssue: 'Token is missing' };
    }

    const provider = this.integrationsService.getProvider('github') as GitHubProvider;
    try {
      const { repos } = await provider.listRepos(creds, { page: 1, perPage: 1 });
      if (repos.length === 0) {
        return { canScan: true };
      }

      const repoName = repos[0].fullName;
      const branch = repos[0].defaultBranch ?? 'main';
      const headers = {
        Authorization: `token ${creds.token}`,
        Accept: 'application/vnd.github.v3+json',
        'User-Agent': 'TinyOps/1.0',
      };

      try {
        await fetchJson(
          `https://api.github.com/repos/${repoName}/branches/${branch}/protection`,
          headers,
        );
        return { canScan: true };
      } catch (e) {
        if (e instanceof HttpError) {
          if (e.status === 403) {
            return { canScan: true, adminIssue: true };
          }
          if (e.status === 404) {
            return { canScan: true };
          }
        }
        return { canScan: true };
      }
    } catch {
      return { canScan: true };
    }
  }

  private generateSuggestions(
    unprotected: string[],
    noReviews: string[],
    noStatusChecks: string[],
    withCodeowners: string[],
    allRepos: string[],
    reposWithCI: Array<{ repo: string; checks: string[] }> = [],
  ): PolicySuggestion[] {
    const suggestions: PolicySuggestion[] = [];
    let id = 0;

    const needsReviews = [...new Set([...unprotected, ...noReviews])];
    if (needsReviews.length > 0) {
      suggestions.push({
        id: `s-${++id}`,
        templateId: 'require-review',
        name: 'Require code review',
        description: 'PRs must have at least one approving review before merge.',
        reason: `${needsReviews.length} ${needsReviews.length === 1 ? 'repo has' : 'repos have'} no required reviews — this catches unreviewed merges.`,
        repos: needsReviews,
        enforcementLevel: 'advisory',
        preChecked: true,
        category: 'branch-protection',
        githubEquivalent: { label: 'No required reviews', status: 'none' as const },
      });
    }

    if (noStatusChecks.length > 0) {
      suggestions.push({
        id: `s-${++id}`,
        templateId: 'require-tests',
        name: 'Require tests to pass',
        description: 'PRs must include test files to be merged.',
        reason: reposWithCI.length > 0
          ? `${noStatusChecks.length} ${noStatusChecks.length === 1 ? 'repo has' : 'repos have'} CI workflows but no TinyOps policy. Adding a policy gives you centralized reporting.`
          : `${noStatusChecks.length} ${noStatusChecks.length === 1 ? 'repo has' : 'repos have'} no required CI checks — tests could be skipped.`,
        repos: noStatusChecks,
        enforcementLevel: 'advisory',
        preChecked: true,
        category: 'testing',
        githubEquivalent: reposWithCI.length > 0
          ? { label: `CI checks: ${[...new Set(reposWithCI.flatMap(r => r.checks))].slice(0, 3).join(', ')}`, status: 'partial' as const }
          : { label: 'No CI status checks required', status: 'none' as const },
      });
    }

    if (withCodeowners.length > 0) {
      suggestions.push({
        id: `s-${++id}`,
        templateId: null,
        name: 'Enforce CODEOWNERS review routing',
        description: 'Require reviews from code owners based on file paths. (Coming soon)',
        reason: `${withCodeowners.length} ${withCodeowners.length === 1 ? 'repo has' : 'repos have'} a CODEOWNERS file that assigns reviewers by file path. Enforcement coming soon.`,
        repos: withCodeowners,
        enforcementLevel: 'advisory',
        preChecked: false,
        category: 'code-review',
        githubEquivalent: undefined,
      });
    }

    if (allRepos.length > 0) {
      suggestions.push({
        id: `s-${++id}`,
        templateId: 'max-pr-size',
        name: 'Limit PR size',
        description: 'PRs must be under 500 lines changed.',
        reason: 'Large PRs are harder to review. This is a universal best practice.',
        repos: allRepos,
        enforcementLevel: 'advisory',
        preChecked: false,
        category: 'pr-quality',
        githubEquivalent: undefined,
      });
    }

    return suggestions;
  }
}

async function fetchJson(url: string, headers: Record<string, string>): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const res = await fetch(url, { headers, signal: controller.signal });
    if (!res.ok) throw new HttpError(res.status, `HTTP ${res.status}: ${res.statusText}`);
    return res.json();
  } finally {
    clearTimeout(timer);
  }
}

async function checkCodeowners(repoName: string, headers: Record<string, string>): Promise<boolean> {
  const paths = [`https://api.github.com/repos/${repoName}/contents/CODEOWNERS`, `https://api.github.com/repos/${repoName}/contents/.github/CODEOWNERS`];
  for (const url of paths) {
    try {
      await fetchJson(url, headers);
      return true;
    } catch {
      continue;
    }
  }
  return false;
}

async function checkCIWorkflows(repoName: string, headers: Record<string, string>): Promise<{ found: boolean; checks: string[] }> {
  try {
    const contents = await fetchJson(
      `https://api.github.com/repos/${repoName}/contents/.github/workflows`,
      headers,
    ) as Array<{ name: string }>;

    if (!Array.isArray(contents) || contents.length === 0) {
      return { found: false, checks: [] };
    }

    const checks: string[] = [];
    for (const file of contents) {
      const name = file.name.toLowerCase();
      if (name.includes('test')) checks.push('test');
      else if (name.includes('lint')) checks.push('lint');
      else if (name.includes('build')) checks.push('build');
      else if (name.includes('deploy')) checks.push('deploy');
      else if (name.includes('ci')) checks.push('ci');
    }

    return { found: checks.length > 0, checks: [...new Set(checks)] };
  } catch {
    return { found: false, checks: [] };
  }
}

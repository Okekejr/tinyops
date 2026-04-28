import { Injectable, NotFoundException } from '@nestjs/common';
import type { OrgScanResult, OrgScanFinding, PolicySuggestion, GitHubRepo } from '@tinyops/shared';
import { IntegrationsService } from './integrations.service';
import { HttpError } from './base.provider';
import type { GitHubProvider } from './providers/github.provider';

interface CacheEntry {
  result: OrgScanResult;
  expiresAt: number;
}

@Injectable()
export class OrgScanService {
  private cache = new Map<string, CacheEntry>();
  private inProgress = new Map<string, Promise<OrgScanResult>>();

  constructor(private readonly integrationsService: IntegrationsService) {}

  async scanOrg(orgId: string): Promise<OrgScanResult> {
    const cached = this.cache.get(orgId);
    if (cached && Date.now() < cached.expiresAt) {
      return { ...cached.result, cachedAt: new Date(cached.expiresAt - 5 * 60 * 1000).toISOString() };
    }

    const existing = this.inProgress.get(orgId);
    if (existing) return existing;

    const promise = this.executeScan(orgId);
    this.inProgress.set(orgId, promise);

    try {
      const result = await promise;
      this.cache.set(orgId, { result, expiresAt: Date.now() + 5 * 60 * 1000 });
      return result;
    } finally {
      this.inProgress.delete(orgId);
    }
  }

  private async executeScan(orgId: string): Promise<OrgScanResult> {
    let creds: Record<string, unknown>;
    try {
      creds = await this.integrationsService.getCredentials(orgId, 'github');
    } catch (e) {
      if (e instanceof NotFoundException) throw e;
      throw e;
    }

    const provider = this.integrationsService.getProvider('github') as GitHubProvider;
    const findings: OrgScanFinding[] = [];
    let partial = false;
    let partialReason: string | undefined;

    if (!creds.token) {
      throw new Error('Invalid GitHub credentials — token is missing');
    }

    let allRepos: GitHubRepo[] = [];
    let page = 1;
    while (allRepos.length < 100) {
      const { repos, hasMore } = await provider.listRepos(creds, { page, perPage: 100 });
      allRepos = allRepos.concat(repos);
      if (!hasMore || allRepos.length >= 100) break;
      page++;
    }
    allRepos = allRepos.slice(0, 100);

    if (allRepos.length === 0) {
      return {
        findings: [],
        suggestions: [],
        summary: { totalRepos: 0, reposScanned: 0, unprotectedRepos: 0, issuesFound: 0 },
        partial: false,
      };
    }

    const scanStart = Date.now();
    const SCAN_TIMEOUT = 60_000;
    let reposScanned = 0;
    let unprotectedCount = 0;
    let findingCounter = 0;
    const reposWithCodeowners: string[] = [];
    const reposWithoutProtection: string[] = [];
    const reposWithoutReviews: string[] = [];
    const reposWithoutStatusChecks: string[] = [];

    const semaphore = { active: 0, maxConcurrency: 5 };

    const waitForSlot = () =>
      new Promise<void>((resolve) => {
        const check = () => {
          if (semaphore.active < semaphore.maxConcurrency) {
            semaphore.active++;
            resolve();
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

      const repoName = repo.fullName;
      const branch = repo.defaultBranch ?? 'main';
      const headers = {
        Authorization: `token ${creds.token}`,
        Accept: 'application/vnd.github.v3+json',
        'User-Agent': 'TinyOps/1.0',
      };

      await waitForSlot();
      try {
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

        reposScanned++;
      } finally {
        releaseSlot();
      }
    };

    const batchSize = 5;
    for (let i = 0; i < allRepos.length; i += batchSize) {
      if (partial) break;
      const batch = allRepos.slice(i, i + batchSize);
      await Promise.allSettled(batch.map(scanRepo));
    }

    const suggestions = this.generateSuggestions(
      reposWithoutProtection,
      reposWithoutReviews,
      reposWithoutStatusChecks,
      reposWithCodeowners,
      allRepos.map((r) => r.fullName),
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

  private generateSuggestions(
    unprotected: string[],
    noReviews: string[],
    noStatusChecks: string[],
    withCodeowners: string[],
    allRepos: string[],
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
      });
    }

    if (noStatusChecks.length > 0) {
      suggestions.push({
        id: `s-${++id}`,
        templateId: 'require-tests',
        name: 'Require tests to pass',
        description: 'PRs must include test files to be merged.',
        reason: `${noStatusChecks.length} ${noStatusChecks.length === 1 ? 'repo has' : 'repos have'} no required CI checks — tests could be skipped.`,
        repos: noStatusChecks,
        enforcementLevel: 'advisory',
        preChecked: true,
        category: 'testing',
      });
    }

    if (withCodeowners.length > 0) {
      suggestions.push({
        id: `s-${++id}`,
        templateId: null,
        name: 'Enforce CODEOWNERS review routing',
        description: 'Require reviews from code owners based on file paths.',
        reason: `${withCodeowners.length} ${withCodeowners.length === 1 ? 'repo has' : 'repos have'} a CODEOWNERS file — enforce it as a policy.`,
        repos: withCodeowners,
        enforcementLevel: 'advisory',
        preChecked: false,
        category: 'code-review',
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

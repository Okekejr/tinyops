import { BaseProvider, type ProviderContext } from '../base.provider';
import type { IntegrationCredentials, ProviderCheck, ProviderAction, ActionResult, ValidateCredentialsResult, GitHubRepo } from '@tinyops/shared';

type GitHubContext = ProviderContext;

export class GitHubProvider extends BaseProvider {
  readonly name = 'github';

  readonly checks: ProviderCheck[] = [
    { name: 'pr.files', description: 'Files changed in a PR', returnType: 'array' },
    { name: 'pr.labels', description: 'Labels on a PR', returnType: 'array' },
    { name: 'pr.review_status', description: 'Review approval status', returnType: 'string' },
    { name: 'repo.open_issues', description: 'Count of open issues', returnType: 'number' },
    { name: 'repo.open_prs', description: 'Count of open PRs', returnType: 'number' },
    { name: 'actions.status', description: 'Latest workflow run status', returnType: 'string' },
    { name: 'pr.age', description: 'Days since PR was opened', returnType: 'number' },
    { name: 'pr.age_hours', description: 'Hours since PR was opened', returnType: 'number' },
    { name: 'pr.lines_changed', description: 'Total lines added + deleted in PR', returnType: 'number' },
    { name: 'repo.pull_requests', description: 'List of open PRs with metadata', returnType: 'array' },
    { name: 'actions.latest_run', description: 'Latest workflow run with metadata', returnType: 'object' },
  ];

  readonly actions: ProviderAction[] = [
    { name: 'pr_comment', description: 'Post a comment on a PR', params: [{ name: 'body', description: 'Comment body', type: 'string', required: true }] },
    { name: 'create_issue', description: 'Create a new issue', params: [
      { name: 'title', description: 'Issue title', type: 'string', required: true },
      { name: 'body', description: 'Issue body', type: 'string', required: false },
      { name: 'labels', description: 'Comma-separated labels', type: 'string', required: false },
    ]},
    { name: 'add_label', description: 'Add label to issue/PR', params: [{ name: 'label', description: 'Label name', type: 'string', required: true }] },
    { name: 'set_commit_status', description: 'Set commit status check on a PR', params: [
      { name: 'sha', description: 'Commit SHA to set status on', type: 'string', required: true },
      { name: 'state', description: 'pending | success | failure | error', type: 'string', required: true },
      { name: 'context', description: 'Status check name (e.g. TinyOps/require-tests)', type: 'string', required: true },
      { name: 'description', description: 'Short description shown in GitHub', type: 'string', required: true },
      { name: 'target_url', description: 'URL for "Details" link', type: 'string', required: false },
    ]},
  ];

  private headers(creds: IntegrationCredentials): Record<string, string> {
    return {
      Authorization: `token ${creds.token}`,
      Accept: 'application/vnd.github.v3+json',
      'User-Agent': 'TinyOps/1.0',
    };
  }

  private resolveRepo(creds: IntegrationCredentials, context?: { repo?: string }): string {
    const repo = context?.repo ?? (creds.repo as string | undefined);
    if (!repo) throw new Error('No repository specified');
    return repo;
  }

  async listRepos(
    creds: IntegrationCredentials,
    options: { page?: number; perPage?: number; search?: string } = {},
  ): Promise<{ repos: GitHubRepo[]; hasMore: boolean }> {
    const { page = 1, perPage = 30, search } = options;
    const h = this.headers(creds);

    let username = creds._username as string | undefined;
    if (!username) {
      const user = await this.httpGet('https://api.github.com/user', h) as { login: string };
      username = user.login;
    }

    let rawRepos: Array<Record<string, unknown>>;

    if (search) {
      const url = `https://api.github.com/search/repositories?q=${encodeURIComponent(search)}+in:name+user:${encodeURIComponent(username)}&per_page=${perPage}&page=${page}&sort=updated`;
      const data = await this.httpGet(url, h) as { items: Array<Record<string, unknown>> };
      rawRepos = data.items ?? [];
    } else {
      const url = `https://api.github.com/user/repos?per_page=${perPage}&page=${page}&sort=updated&affiliation=owner,collaborator,organization_member`;
      rawRepos = await this.httpGet(url, h) as Array<Record<string, unknown>>;
    }

    const repos: GitHubRepo[] = rawRepos.map((r) => ({
      id: r.id as number,
      fullName: r.full_name as string,
      name: r.name as string,
      owner: (r.owner as Record<string, unknown>).login as string,
      ownerAvatar: (r.owner as Record<string, unknown>).avatar_url as string,
      private: r.private as boolean,
      updatedAt: r.updated_at as string,
      defaultBranch: r.default_branch as string,
    }));

    return { repos, hasMore: rawRepos.length === perPage };
  }

  async validateCredentials(creds: IntegrationCredentials): Promise<ValidateCredentialsResult> {
    const res = await fetch('https://api.github.com/user', { headers: this.headers(creds) });
    if (!res.ok) return { valid: false, enriched: creds };

    const scopeHeader = res.headers.get('x-oauth-scopes');
    const isClassicPat = scopeHeader !== null;

    if (isClassicPat) {
      const scopes = scopeHeader.split(',').map((s) => s.trim());
      const hasRepoScope = scopes.some((s) => s === 'repo' || s === 'public_repo');
      if (!hasRepoScope) throw new Error('Token requires the "repo" scope to access repositories');
    } else {
      const testRes = await fetch('https://api.github.com/user/repos?per_page=1', { headers: this.headers(creds) });
      if (!testRes.ok) throw new Error('Token requires repository access permissions');
    }

    const user = await res.json() as { login: string; avatar_url: string };

    let orgAvatarUrl: string | undefined;
    try {
      const orgsRes = await fetch('https://api.github.com/user/orgs?per_page=1', {
        headers: this.headers(creds),
      });
      if (orgsRes.ok) {
        const orgs = (await orgsRes.json()) as { avatar_url?: string }[];
        if (orgs.length > 0 && typeof orgs[0].avatar_url === 'string') {
          orgAvatarUrl = orgs[0].avatar_url;
        }
      }
    } catch {
      // Best-effort — don't fail credential validation for avatar fetch
    }

    return {
      valid: true,
      enriched: { ...creds, _username: user.login, _avatarUrl: user.avatar_url, _orgAvatarUrl: orgAvatarUrl },
    };
  }

  async fetchData(creds: IntegrationCredentials, check: string, context?: ProviderContext): Promise<unknown> {
    const h = this.headers(creds);

    try {
      switch (check) {
        case 'pr.age': {
          const repo = this.resolveRepo(creds, context);
          if (context?.prNumber) {
            const pr = await this.httpGet(`https://api.github.com/repos/${repo}/pulls/${context.prNumber}`, h) as { created_at: string; title: string; html_url: string; number: number };
            return { value: Math.floor((Date.now() - new Date(pr.created_at).getTime()) / (1000 * 60 * 60 * 24)), pr: { title: pr.title, number: pr.number, url: pr.html_url } };
          }
          const prs = await this.getOpenPrsWithAge(creds, repo, 'days');
          if (prs.length === 0) return 0;
          return prs;
        }
        case 'pr.age_hours': {
          const repo = this.resolveRepo(creds, context);
          if (context?.prNumber) {
            const pr = await this.httpGet(`https://api.github.com/repos/${repo}/pulls/${context.prNumber}`, h) as { created_at: string; title: string; html_url: string; number: number };
            return { value: Math.floor((Date.now() - new Date(pr.created_at).getTime()) / (1000 * 60 * 60)), pr: { title: pr.title, number: pr.number, url: pr.html_url } };
          }
          const prs = await this.getOpenPrsWithAge(creds, repo, 'hours');
          if (prs.length === 0) return 0;
          return prs;
        }
        case 'pr.lines_changed': {
          const repo = this.resolveRepo(creds, context);
          if (context?.prNumber) {
            const pr = await this.httpGet(`https://api.github.com/repos/${repo}/pulls/${context.prNumber}`, h) as { additions: number; deletions: number; title: string; html_url: string; number: number };
            return { value: (pr.additions ?? 0) + (pr.deletions ?? 0), pr: { title: pr.title, number: pr.number, url: pr.html_url } };
          }
          const prs = await this.getOpenPrsWithLines(creds, repo);
          if (prs.length === 0) return 0;
          return prs;
        }
        case 'repo.pull_requests': {
          const repo = this.resolveRepo(creds, context);
          const prState = context?.state === 'merged' ? 'closed' : 'open';
          const sortParam = context?.state === 'merged' ? '&sort=updated&direction=desc' : '';
          const listPrs = await this.httpGet(`https://api.github.com/repos/${repo}/pulls?state=${prState}&per_page=100${sortParam}`, h) as Array<Record<string, unknown>>;
          const filtered = context?.state === 'merged'
            ? listPrs.filter((pr) => pr.merged_at !== null)
            : listPrs;
          const nonDraft = filtered.filter((pr) => !pr.draft);

          const BATCH = 10;
          const PER_REQUEST_TIMEOUT_MS = 30_000;
          const enriched: Array<Record<string, unknown>> = [];
          for (let i = 0; i < nonDraft.length; i += BATCH) {
            const batch = nonDraft.slice(i, i + BATCH);
            const details = await Promise.allSettled(
              batch.map((pr) =>
                this.httpGet(
                  `https://api.github.com/repos/${repo}/pulls/${pr.number}`,
                  h,
                  PER_REQUEST_TIMEOUT_MS,
                ) as Promise<Record<string, unknown>>,
              ),
            );
            for (let j = 0; j < batch.length; j++) {
              const detail = details[j];
              const base = batch[j];
              const additions = detail.status === 'fulfilled' ? ((detail.value.additions as number) ?? null) : null;
              const deletions = detail.status === 'fulfilled' ? ((detail.value.deletions as number) ?? null) : null;
              const linesChanged = (additions !== null && deletions !== null) ? additions + deletions : null;
              enriched.push({
                number: base.number,
                title: base.title,
                author: (base.user as Record<string, unknown>)?.login,
                isDraft: base.draft,
                age: Math.floor((Date.now() - new Date(base.created_at as string).getTime()) / (1000 * 60 * 60 * 24)),
                additions,
                deletions,
                linesChanged,
                url: base.html_url,
                createdAt: base.created_at,
                updatedAt: base.updated_at,
              });
            }
          }
          return enriched;
        }
        case 'repo.open_issues': {
          const repo = this.resolveRepo(creds, context);
          const data = await this.httpGet(`https://api.github.com/repos/${repo}`, h) as { open_issues_count: number };
          return data.open_issues_count;
        }
        case 'repo.open_prs': {
          const repo = this.resolveRepo(creds, context);
          const data = await this.httpGet(
            `https://api.github.com/search/issues?q=repo:${encodeURIComponent(repo)}+type:pr+state:open`,
            h,
          ) as { total_count: number; incomplete_results: boolean; items: unknown[] };
          return data.total_count;
        }
        case 'actions.recent_runs': {
          const repo = this.resolveRepo(creds, context);
          const data = await this.httpGet(`https://api.github.com/repos/${repo}/actions/runs?per_page=20`, h) as { workflow_runs: Array<{ conclusion: string | null }> };
          return (data.workflow_runs ?? [])
            .filter((r) => r.conclusion !== null)
            .map((r) => ({ conclusion: r.conclusion }));
        }
        case 'actions.status': {
          const repo = this.resolveRepo(creds, context);
          const data = await this.httpGet(`https://api.github.com/repos/${repo}/actions/runs?per_page=1`, h) as { workflow_runs: { conclusion: string }[] };
          return data.workflow_runs?.[0]?.conclusion ?? 'unknown';
        }
        case 'actions.latest_run': {
          const repo = this.resolveRepo(creds, context);
          const data = await this.httpGet(`https://api.github.com/repos/${repo}/actions/runs?per_page=1`, h) as {
            workflow_runs: Array<{ conclusion: string | null; name: string; created_at: string; html_url: string }>;
          };
          const run = data.workflow_runs?.[0];
          if (!run) return null;
          return {
            conclusion: run.conclusion ?? 'pending',
            name: run.name,
            createdAt: run.created_at,
            htmlUrl: run.html_url,
          };
        }
        case 'pr.files': {
          const repo = this.resolveRepo(creds, context);
          const prNumber = context?.prNumber;
          let targetPr: number;
          if (prNumber) {
            targetPr = prNumber;
          } else {
            const prs = await this.httpGet(`https://api.github.com/repos/${repo}/pulls?state=open&per_page=1&sort=updated`, h) as { number: number }[];
            if (!prs.length) return [];
            targetPr = prs[0].number;
          }
          const files = await this.httpGet(`https://api.github.com/repos/${repo}/pulls/${targetPr}/files`, h) as { filename: string }[];
          return files.map((f) => f.filename);
        }
        case 'pr.labels': {
          const repo = this.resolveRepo(creds, context);
          const prs = await this.httpGet(`https://api.github.com/repos/${repo}/pulls?state=open&per_page=1&sort=updated`, h) as { labels: { name: string }[] }[];
          if (!prs.length) return [];
          return prs[0].labels.map((l) => l.name);
        }
        case 'pr.review_status': {
          const repo = this.resolveRepo(creds, context);
          if (context?.prNumber) {
            const reviews = await this.httpGet(`https://api.github.com/repos/${repo}/pulls/${context.prNumber}/reviews`, h) as { state: string }[];
            const approved = reviews.some((r) => r.state === 'APPROVED');
            const pr = await this.httpGet(`https://api.github.com/repos/${repo}/pulls/${context.prNumber}`, h) as { title: string; html_url: string; number: number };
            return { value: approved ? 'approved' : 'pending', pr: { title: pr.title, number: pr.number, url: pr.html_url } };
          }
          const prs = await this.getOpenPrsWithReviewStatus(creds, repo);
          if (prs.length === 0) return 'none';
          return prs;
        }
        default:
          throw new Error(`Unsupported check: ${check}`);
      }
    } catch (err) {
      if ((err as Error).message?.includes('HTTP 404')) {
        throw new Error(`Repository not found or inaccessible. It may have been deleted or your token's access was revoked.`);
      }
      throw err;
    }
  }

  private async getOpenPrsWithAge(creds: IntegrationCredentials, repo: string, unit: 'days' | 'hours') {
    const h = this.headers(creds);
    const prs = await this.httpGet(
      `https://api.github.com/repos/${repo}/pulls?state=open&per_page=100&sort=created&direction=asc`,
      h,
    ) as Array<{ number: number; title: string; html_url: string; created_at: string; draft: boolean }>;
    const divisor = unit === 'days' ? (1000 * 60 * 60 * 24) : (1000 * 60 * 60);
    return prs
      .filter((pr) => !pr.draft)
      .map((pr) => ({
        value: Math.floor((Date.now() - new Date(pr.created_at).getTime()) / divisor),
        pr: { title: pr.title, number: pr.number, url: pr.html_url },
      }));
  }

  private async getOpenPrsWithLines(creds: IntegrationCredentials, repo: string) {
    const h = this.headers(creds);
    const prs = await this.httpGet(
      `https://api.github.com/repos/${repo}/pulls?state=open&per_page=100`,
      h,
    ) as Array<{ number: number; title: string; html_url: string; draft: boolean }>;
    const nonDraft = prs.filter((pr) => !pr.draft);
    const results: Array<{ value: number; pr: { title: string; number: number; url: string } }> = [];
    for (const pr of nonDraft.slice(0, 20)) {
      const detail = await this.httpGet(`https://api.github.com/repos/${repo}/pulls/${pr.number}`, h) as { additions: number; deletions: number };
      results.push({
        value: (detail.additions ?? 0) + (detail.deletions ?? 0),
        pr: { title: pr.title, number: pr.number, url: pr.html_url },
      });
    }
    return results;
  }

  private async getOpenPrsWithReviewStatus(creds: IntegrationCredentials, repo: string) {
    const h = this.headers(creds);
    const prs = await this.httpGet(
      `https://api.github.com/repos/${repo}/pulls?state=open&per_page=100`,
      h,
    ) as Array<{ number: number; title: string; html_url: string; draft: boolean }>;
    const nonDraft = prs.filter((pr) => !pr.draft);
    const results: Array<{ value: string; pr: { title: string; number: number; url: string } }> = [];
    for (const pr of nonDraft.slice(0, 20)) {
      const reviews = await this.httpGet(`https://api.github.com/repos/${repo}/pulls/${pr.number}/reviews`, h) as { state: string }[];
      const approved = reviews.some((r) => r.state === 'APPROVED');
      results.push({
        value: approved ? 'approved' : 'pending',
        pr: { title: pr.title, number: pr.number, url: pr.html_url },
      });
    }
    return results;
  }

  private async getLatestPrNumber(creds: IntegrationCredentials, repo: string): Promise<number | null> {
    const h = this.headers(creds);
    const prs = await this.httpGet(
      `https://api.github.com/repos/${repo}/pulls?state=open&sort=updated&direction=desc&per_page=1`,
      h,
    ) as { number: number }[];
    return prs.length > 0 ? prs[0].number : null;
  }

  async executeAction(creds: IntegrationCredentials, method: string, params: Record<string, unknown>, context?: GitHubContext): Promise<ActionResult> {
    const repo = this.resolveRepo(creds, context);
    const h = this.headers(creds);

    try {
      switch (method) {
        case 'pr_comment': {
          let prNumber = params.pr_number ?? params.number;
          if (!prNumber) {
            const prs = await this.httpGet(`https://api.github.com/repos/${repo}/pulls?state=open&per_page=1&sort=updated`, h) as { number: number }[];
            if (!prs.length) return { success: false, error: 'No open PRs found to comment on' };
            prNumber = prs[0].number;
          }
          await this.httpPost(`https://api.github.com/repos/${repo}/issues/${prNumber}/comments`, { body: params.body }, h);
          return { success: true, data: { commented: true, pr: prNumber } };
        }
        case 'create_issue': {
          const labels = typeof params.labels === 'string' ? params.labels.split(',').map((l: string) => l.trim()) : [];
          const data = await this.httpPost(`https://api.github.com/repos/${repo}/issues`, {
            title: params.title,
            body: params.body,
            labels,
          }, h);
          return { success: true, data };
        }
        case 'add_label': {
          let issueNumber = params.issue_number ?? params.number;
          if (!issueNumber) {
            const prs = await this.httpGet(`https://api.github.com/repos/${repo}/pulls?state=open&per_page=1&sort=updated`, h) as { number: number }[];
            if (!prs.length) return { success: false, error: 'No open PRs/issues found to label' };
            issueNumber = prs[0].number;
          }
          await this.httpPost(`https://api.github.com/repos/${repo}/issues/${issueNumber}/labels`, { labels: [params.label] }, h);
          return { success: true, data: { labeled: true, issue: issueNumber } };
        }
        case 'set_commit_status': {
          const sha = (params.sha as string) ?? context?.sha;
          if (!sha) return { success: false, error: 'No commit SHA provided' };
          const validStates = ['pending', 'success', 'failure', 'error'];
          const state = params.state as string;
          if (!validStates.includes(state)) return { success: false, error: `Invalid state: ${state}` };
          const desc = String(params.description ?? '');
          await this.httpPost(
            `https://api.github.com/repos/${repo}/statuses/${sha}`,
            {
              state,
              context: params.context ?? 'TinyOps',
              description: desc.length > 140 ? desc.slice(0, 137) + '...' : desc,
              target_url: params.target_url ?? undefined,
            },
            h,
          );
          return { success: true, data: { statusSet: true, sha, state } };
        }
        default:
          return { success: false, error: `Unknown action: ${method}` };
      }
    } catch (err) {
      if ((err as Error).message?.includes('HTTP 404')) {
        return { success: false, error: `Repository "${repo}" not found or inaccessible. It may have been deleted or your token's access was revoked.` };
      }
      throw err;
    }
  }
}

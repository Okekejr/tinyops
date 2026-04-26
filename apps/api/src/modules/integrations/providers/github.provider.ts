import { BaseProvider } from '../base.provider';
import type { IntegrationCredentials, ProviderCheck, ProviderAction, ActionResult } from '@tinyops/shared';

export class GitHubProvider extends BaseProvider {
  readonly name = 'github';

  readonly checks: ProviderCheck[] = [
    { name: 'pr.files', description: 'Files changed in a PR', returnType: 'array' },
    { name: 'pr.labels', description: 'Labels on a PR', returnType: 'array' },
    { name: 'pr.review_status', description: 'Review approval status', returnType: 'string' },
    { name: 'repo.open_issues', description: 'Count of open issues', returnType: 'number' },
    { name: 'repo.open_prs', description: 'Count of open PRs', returnType: 'number' },
    { name: 'actions.status', description: 'Latest workflow run status', returnType: 'string' },
  ];

  readonly actions: ProviderAction[] = [
    { name: 'pr_comment', description: 'Post a comment on a PR', params: [{ name: 'body', description: 'Comment body', type: 'string', required: true }] },
    { name: 'create_issue', description: 'Create a new issue', params: [
      { name: 'title', description: 'Issue title', type: 'string', required: true },
      { name: 'body', description: 'Issue body', type: 'string', required: false },
      { name: 'labels', description: 'Comma-separated labels', type: 'string', required: false },
    ]},
    { name: 'add_label', description: 'Add label to issue/PR', params: [{ name: 'label', description: 'Label name', type: 'string', required: true }] },
  ];

  private headers(creds: IntegrationCredentials): Record<string, string> {
    return {
      Authorization: `token ${creds.token}`,
      Accept: 'application/vnd.github.v3+json',
      'User-Agent': 'TinyOps/1.0',
    };
  }

  async fetchData(creds: IntegrationCredentials, check: string): Promise<unknown> {
    const repo = creds.repo as string;
    const h = this.headers(creds);

    switch (check) {
      case 'repo.open_issues': {
        const data = await this.httpGet(`https://api.github.com/repos/${repo}`, h) as { open_issues_count: number };
        return data.open_issues_count;
      }
      case 'repo.open_prs': {
        const data = await this.httpGet(`https://api.github.com/repos/${repo}/pulls?state=open&per_page=1`, h) as unknown[];
        const linkHeader = ''; // simplified — count from response
        return Array.isArray(data) ? data.length : 0;
      }
      case 'actions.status': {
        const data = await this.httpGet(`https://api.github.com/repos/${repo}/actions/runs?per_page=1`, h) as { workflow_runs: { conclusion: string }[] };
        return data.workflow_runs?.[0]?.conclusion ?? 'unknown';
      }
      default:
        throw new Error(`Unsupported check: ${check}`);
    }
  }

  async executeAction(creds: IntegrationCredentials, method: string, params: Record<string, unknown>): Promise<ActionResult> {
    const repo = creds.repo as string;
    const h = this.headers(creds);

    switch (method) {
      case 'pr_comment': {
        const prNumber = params.pr_number ?? params.number;
        await this.httpPost(`https://api.github.com/repos/${repo}/issues/${prNumber}/comments`, { body: params.body }, h);
        return { success: true, data: { commented: true } };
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
        const issueNumber = params.issue_number ?? params.number;
        await this.httpPost(`https://api.github.com/repos/${repo}/issues/${issueNumber}/labels`, { labels: [params.label] }, h);
        return { success: true, data: { labeled: true } };
      }
      default:
        return { success: false, error: `Unknown action: ${method}` };
    }
  }

  async validateCredentials(creds: IntegrationCredentials): Promise<boolean> {
    try {
      await this.httpGet('https://api.github.com/user', this.headers(creds));
      return true;
    } catch {
      return false;
    }
  }
}

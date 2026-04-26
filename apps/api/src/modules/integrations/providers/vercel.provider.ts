import { BaseProvider } from '../base.provider';
import type { IntegrationCredentials, ProviderCheck, ProviderAction, ActionResult, ValidateCredentialsResult } from '@tinyops/shared';

export class VercelProvider extends BaseProvider {
  readonly name = 'vercel';

  readonly checks: ProviderCheck[] = [
    { name: 'billing.mtd', description: 'Month-to-date spend in USD', returnType: 'number' },
    { name: 'billing.projected', description: 'Projected monthly spend', returnType: 'number' },
    { name: 'deployment.status', description: 'Latest deployment status', returnType: 'string' },
    { name: 'deployment.domain', description: 'Latest deployment URL', returnType: 'string' },
    { name: 'usage.bandwidth', description: 'Bandwidth usage in GB', returnType: 'number' },
    { name: 'usage.serverless_invocations', description: 'Serverless function invocations', returnType: 'number' },
  ];

  readonly actions: ProviderAction[] = [
    { name: 'redeploy', description: 'Trigger a redeployment', params: [{ name: 'project', description: 'Project name (optional)', type: 'string', required: false }] },
    { name: 'rollback', description: 'Rollback to previous deployment', params: [{ name: 'project', description: 'Project name', type: 'string', required: true }] },
  ];

  private headers(creds: IntegrationCredentials): Record<string, string> {
    return { Authorization: `Bearer ${creds.token}` };
  }

  private buildUrl(base: string, creds: IntegrationCredentials, extra: Record<string, string> = {}): string {
    const params = new URLSearchParams(extra);
    if (creds.teamId) params.set('teamId', String(creds.teamId));
    const qs = params.toString();
    return qs ? `${base}?${qs}` : base;
  }

  async fetchData(creds: IntegrationCredentials, check: string, _context?: { repo?: string }): Promise<unknown> {
    const h = this.headers(creds);

    switch (check) {
      case 'billing.mtd':
      case 'billing.projected': {
        const now = new Date();
        const period = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
        const url = this.buildUrl('https://api.vercel.com/v1/billing/usage', creds, { period });
        const data = await this.httpGet(url, h) as Record<string, unknown>;
        return check === 'billing.mtd' ? data.totalAmount : data.projectedAmount;
      }
      case 'deployment.status': {
        const url = this.buildUrl('https://api.vercel.com/v6/deployments', creds, { limit: '1' });
        const data = await this.httpGet(url, h) as { deployments: { state: string }[] };
        return data.deployments?.[0]?.state ?? 'unknown';
      }
      case 'deployment.domain': {
        const url = this.buildUrl('https://api.vercel.com/v6/deployments', creds, { limit: '1' });
        const data = await this.httpGet(url, h) as { deployments: { url: string }[] };
        return data.deployments?.[0]?.url ?? '';
      }
      case 'usage.bandwidth': {
        const url = this.buildUrl('https://api.vercel.com/v1/usage', creds);
        const data = await this.httpGet(url, h) as { bandwidth: { total: number } };
        return (data.bandwidth?.total ?? 0) / (1024 * 1024 * 1024);
      }
      case 'usage.serverless_invocations': {
        const url = this.buildUrl('https://api.vercel.com/v1/usage', creds);
        const data = await this.httpGet(url, h) as { serverlessFunctionExecution: { total: number } };
        return data.serverlessFunctionExecution?.total ?? 0;
      }
      default:
        throw new Error(`Unsupported check: ${check}`);
    }
  }

  async executeAction(creds: IntegrationCredentials, method: string, params: Record<string, unknown>, _context?: { repo?: string }): Promise<ActionResult> {
    const h = this.headers(creds);

    switch (method) {
      case 'redeploy': {
        const extra: Record<string, string> = { limit: '1' };
        if (params.project) extra.project = String(params.project);
        const listUrl = this.buildUrl('https://api.vercel.com/v6/deployments', creds, extra);
        const data = await this.httpGet(listUrl, h) as { deployments: { uid: string }[] };
        if (!data.deployments?.[0]) return { success: false, error: 'No deployment found' };
        const deployUrl = this.buildUrl('https://api.vercel.com/v13/deployments', creds);
        const result = await this.httpPost(deployUrl, {
          deploymentId: data.deployments[0].uid,
        }, h);
        return { success: true, data: result };
      }
      case 'rollback': {
        const project = params.project ? String(params.project) : undefined;
        if (!project) {
          return { success: false, error: 'Project name is required for rollback' };
        }
        const rollbackExtra: Record<string, string> = { limit: '2', project };
        const rollbackListUrl = this.buildUrl('https://api.vercel.com/v6/deployments', creds, rollbackExtra);
        const rollbackData = await this.httpGet(rollbackListUrl, h) as { deployments: { uid: string }[] };
        if (!rollbackData.deployments?.[1]) {
          return { success: false, error: 'No previous deployment found to rollback to' };
        }
        const rollbackUrl = this.buildUrl('https://api.vercel.com/v13/deployments', creds);
        const rollbackResult = await this.httpPost(rollbackUrl, {
          deploymentId: rollbackData.deployments[1].uid,
        }, h);
        return { success: true, data: rollbackResult };
      }
      default:
        return { success: false, error: `Unknown action: ${method}` };
    }
  }

  async validateCredentials(creds: IntegrationCredentials): Promise<ValidateCredentialsResult> {
    try {
      await this.httpGet('https://api.vercel.com/v2/user', this.headers(creds));
      return { valid: true, enriched: creds };
    } catch {
      return { valid: false, enriched: creds };
    }
  }
}

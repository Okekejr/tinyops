import { z } from 'zod';
import { BaseProvider, HttpError } from '../base.provider';
import type { IntegrationCredentials, ProviderCheck, ProviderAction, ActionResult, ValidateCredentialsResult } from '@tinyops/shared';

const VercelBillingChargeSchema = z.object({
  BilledCost: z.number(),
  ChargeCategory: z.string().optional(),
  ChargePeriodStart: z.string().optional(),
  ChargePeriodEnd: z.string().optional(),
  ServiceName: z.string().optional(),
  ConsumedQuantity: z.number().nullable().optional(),
  ConsumedUnit: z.string().nullable().optional(),
});

const VercelDeploymentSchema = z.object({
  uid: z.string(),
  name: z.string().optional(),
  url: z.string().optional(),
  state: z.string().optional(),
  createdAt: z.union([z.number(), z.string()]).optional(),
  created: z.union([z.number(), z.string()]).optional(),
  meta: z.record(z.unknown()).optional(),
});

const VercelDeploymentsResponseSchema = z.object({
  deployments: z.array(VercelDeploymentSchema),
});


function parseResponse<T>(schema: z.ZodType<T>, raw: unknown, context: string): T {
  const result = schema.safeParse(raw);
  if (!result.success) {
    throw new Error(`Vercel API response validation failed (${context}): ${result.error.issues.map(i => i.message).join(', ')}`);
  }
  return result.data;
}

export class VercelProvider extends BaseProvider {
  readonly name = 'vercel';

  readonly checks: ProviderCheck[] = [
    { name: 'billing.mtd', description: 'Month-to-date spend in USD', returnType: 'number' },
    { name: 'billing.projected', description: 'Projected monthly spend', returnType: 'number' },
    { name: 'deployment.status', description: 'Latest deployment status', returnType: 'string' },
    { name: 'deployment.domain', description: 'Latest deployment URL', returnType: 'string' },
    { name: 'deployment.latest', description: 'Latest deployment metadata', returnType: 'object' },
    { name: 'deployment.list', description: 'Recent deployments (up to 5)', returnType: 'array' },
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

  private async fetchBillingCharges(creds: IntegrationCredentials, headers: Record<string, string>): Promise<z.infer<typeof VercelBillingChargeSchema>[]> {
    const now = new Date();
    const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
    const to = now.toISOString();
    const url = this.buildUrl('https://api.vercel.com/v1/billing/charges', creds, { from, to });

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30_000);
    try {
      const res = await fetch(url, { headers, signal: controller.signal });
      if (!res.ok) throw new HttpError(res.status, `HTTP ${res.status}: ${res.statusText}`);
      const text = await res.text();
      const charges: z.infer<typeof VercelBillingChargeSchema>[] = [];
      for (const line of text.split('\n')) {
        if (!line.trim()) continue;
        const parsed = VercelBillingChargeSchema.safeParse(JSON.parse(line));
        if (parsed.success) {
          charges.push(parsed.data);
        }
      }
      return charges;
    } finally {
      clearTimeout(timer);
    }
  }

  async fetchData(creds: IntegrationCredentials, check: string, _context?: { repo?: string }): Promise<unknown> {
    const h = this.headers(creds);

    switch (check) {
      case 'billing.mtd':
      case 'billing.projected': {
        if (!creds.teamId) {
          return 0;
        }
        try {
          const charges = await this.fetchBillingCharges(creds, h);
          const mtd = Math.round(charges.reduce((sum, c) => sum + c.BilledCost, 0) * 100) / 100;
          if (check === 'billing.projected') {
            const now = new Date();
            const dayOfMonth = now.getUTCDate();
            const daysInMonth = new Date(now.getUTCFullYear(), now.getUTCMonth() + 1, 0).getUTCDate();
            return dayOfMonth > 0 ? Math.round((mtd / dayOfMonth) * daysInMonth * 100) / 100 : 0;
          }
          return mtd;
        } catch (err) {
          if (err instanceof HttpError && (err.status === 404 || err.status === 403)) {
            return 0;
          }
          throw err;
        }
      }
      case 'deployment.status': {
        const url = this.buildUrl('https://api.vercel.com/v6/deployments', creds, { limit: '1' });
        const raw = await this.httpGet(url, h);
        const data = parseResponse(VercelDeploymentsResponseSchema, raw, 'deployments');
        return data.deployments[0]?.state ?? 'unknown';
      }
      case 'deployment.domain': {
        const url = this.buildUrl('https://api.vercel.com/v6/deployments', creds, { limit: '1' });
        const raw = await this.httpGet(url, h);
        const data = parseResponse(VercelDeploymentsResponseSchema, raw, 'deployments');
        return data.deployments[0]?.url ?? '';
      }
      case 'deployment.latest': {
        const url = this.buildUrl('https://api.vercel.com/v6/deployments', creds, { limit: '1' });
        const raw = await this.httpGet(url, h);
        const data = parseResponse(VercelDeploymentsResponseSchema, raw, 'deployments');
        const d = data.deployments[0];
        if (!d) return null;
        return {
          uid: d.uid,
          url: d.url,
          state: d.state,
          createdAt: d.createdAt ?? d.created,
          commitSha: d.meta?.githubCommitSha ?? null,
          commitMessage: d.meta?.githubCommitMessage ?? 'Manual deployment',
          commitAuthor: d.meta?.githubCommitAuthorName ?? 'Unknown',
        };
      }
      case 'deployment.list': {
        const url = this.buildUrl('https://api.vercel.com/v6/deployments', creds, { limit: '5' });
        const raw = await this.httpGet(url, h);
        const data = parseResponse(VercelDeploymentsResponseSchema, raw, 'deployments');
        return data.deployments.map((d) => ({
          uid: d.uid,
          url: d.url,
          state: d.state,
          createdAt: d.createdAt ?? d.created,
          commitSha: d.meta?.githubCommitSha ?? null,
          commitMessage: d.meta?.githubCommitMessage ?? 'Manual deployment',
          commitAuthor: d.meta?.githubCommitAuthorName ?? 'Unknown',
        }));
      }
      case 'usage.bandwidth':
      case 'usage.serverless_invocations': {
        if (!creds.teamId) {
          return 0;
        }
        try {
          const charges = await this.fetchBillingCharges(creds, h);
          if (check === 'usage.bandwidth') {
            const bandwidthCharges = charges.filter(c =>
              c.ServiceName?.toLowerCase().includes('bandwidth') ||
              c.ConsumedUnit?.toLowerCase().includes('gb')
            );
            return Math.round(bandwidthCharges.reduce((sum, c) => sum + (c.ConsumedQuantity ?? 0), 0) * 100) / 100;
          }
          const invocationCharges = charges.filter(c =>
            c.ServiceName?.toLowerCase().includes('serverless') ||
            c.ServiceName?.toLowerCase().includes('function')
          );
          return Math.round(invocationCharges.reduce((sum, c) => sum + (c.ConsumedQuantity ?? 0), 0));
        } catch (err) {
          if (err instanceof HttpError && (err.status === 404 || err.status === 403)) {
            return 0;
          }
          throw err;
        }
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
        if (params.project) extra.projectId = String(params.project);
        const listUrl = this.buildUrl('https://api.vercel.com/v6/deployments', creds, extra);
        const raw = await this.httpGet(listUrl, h);
        const data = parseResponse(VercelDeploymentsResponseSchema, raw, 'deployments');
        if (!data.deployments[0]) return { success: false, error: 'No deployment found' };
        const deployUrl = this.buildUrl('https://api.vercel.com/v13/deployments', creds);
        const result = await this.httpPost(deployUrl, {
          name: data.deployments[0].name ?? 'redeployment',
          deploymentId: data.deployments[0].uid,
        }, h);
        return { success: true, data: result };
      }
      case 'rollback': {
        const project = params.project ? String(params.project) : undefined;
        if (!project) {
          return { success: false, error: 'Project name is required for rollback' };
        }
        try {
          const rollbackExtra: Record<string, string> = { limit: '2', projectId: project };
          const rollbackListUrl = this.buildUrl('https://api.vercel.com/v6/deployments', creds, rollbackExtra);
          const rollbackRaw = await this.httpGet(rollbackListUrl, h);
          const rollbackData = parseResponse(VercelDeploymentsResponseSchema, rollbackRaw, 'deployments');
          if (!rollbackData.deployments[1]) {
            return { success: false, error: 'Only one deployment exists — nothing to roll back to' };
          }
          const rollbackUrl = this.buildUrl('https://api.vercel.com/v13/deployments', creds);
          const rollbackResult = await this.httpPost(rollbackUrl, {
            deploymentId: rollbackData.deployments[1].uid,
          }, h) as Record<string, unknown>;
          return {
            success: true,
            data: {
              deploymentId: rollbackData.deployments[1].uid,
              url: rollbackResult.url ?? rollbackData.deployments[1].url,
              note: 'This triggers a rebuild of the previous deployment (~2-3 minutes)',
            },
          };
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          if (message.includes('HTTP 403')) {
            return { success: false, error: 'Vercel token may have expired or lacks deployment permissions' };
          }
          if (message.includes('HTTP 404')) {
            return { success: false, error: 'Project not found — verify the project name matches your Vercel dashboard' };
          }
          return { success: false, error: `Rollback failed: ${message}` };
        }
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

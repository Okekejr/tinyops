import { BaseProvider } from '../base.provider';
import type { IntegrationCredentials, ProviderCheck, ProviderAction, ActionResult, ValidateCredentialsResult } from '@tinyops/shared';
import { ProviderCheckUnavailableError } from '../errors';

export class SupabaseProvider extends BaseProvider {
  readonly name = 'supabase';

  readonly checks: ProviderCheck[] = [
    { name: 'table.{name}.count', description: 'Row count of a table', returnType: 'number', status: 'live' },
    { name: 'auth.users_count', description: 'Total auth users', returnType: 'number', status: 'live' },
    { name: 'db.size', description: 'Database size in bytes', returnType: 'number', status: 'coming_soon' },
    { name: 'storage.usage', description: 'Storage bucket usage in bytes', returnType: 'number', status: 'coming_soon' },
    { name: 'edge_functions.invocations', description: 'Edge function invocation count', returnType: 'number', status: 'coming_soon' },
  ];

  readonly actions: ProviderAction[] = [];

  private headers(creds: IntegrationCredentials): Record<string, string> {
    return {
      apikey: creds.serviceRoleKey as string,
      Authorization: `Bearer ${creds.serviceRoleKey}`,
    };
  }

  async fetchData(creds: IntegrationCredentials, check: string, _context?: { repo?: string }): Promise<unknown> {
    const url = creds.projectUrl as string;
    const h = this.headers(creds);

    if (check.startsWith('table.') && check.endsWith('.count')) {
      const tableName = check.replace('table.', '').replace('.count', '');
      if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(tableName)) {
        throw new Error(`Invalid table name: ${tableName}`);
      }
      const data = await this.httpGet(
        `${url}/rest/v1/${encodeURIComponent(tableName)}?select=count`,
        { ...h, Prefer: 'count=exact', Range: '0-0' },
      );
      if (Array.isArray(data) && data.length > 0) {
        return (data[0] as Record<string, unknown>).count ?? 0;
      }
      return 0;
    }

    switch (check) {
      case 'auth.users_count': {
        const data = await this.httpGet(`${url}/auth/v1/admin/users?per_page=1`, h) as { total: number };
        return data.total ?? 0;
      }
      case 'db.size':
      case 'storage.usage':
      case 'edge_functions.invocations':
        throw new ProviderCheckUnavailableError(check, 'supabase');
      default:
        throw new Error(`Unsupported check: ${check}`);
    }
  }

  async executeAction(_creds: IntegrationCredentials, method: string, _params: Record<string, unknown>, _context?: { repo?: string }): Promise<ActionResult> {
    return { success: false, error: `Supabase does not currently support actions. Received: ${method}` };
  }

  async validateCredentials(creds: IntegrationCredentials): Promise<ValidateCredentialsResult> {
    try {
      const url = creds.projectUrl as string;
      await this.httpGet(`${url}/rest/v1/`, this.headers(creds));
      return { valid: true, enriched: creds };
    } catch {
      return { valid: false, enriched: creds };
    }
  }
}

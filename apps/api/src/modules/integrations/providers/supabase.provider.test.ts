import { describe, it, expect, vi, beforeEach } from 'vitest';
import { SupabaseProvider } from './supabase.provider';

const provider = new SupabaseProvider();
const creds = { projectUrl: 'https://abc.supabase.co', serviceRoleKey: 'test-key' };

function mockFetch(data: unknown, opts: { ok?: boolean; status?: number } = {}) {
  return vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
    ok: opts.ok ?? true,
    status: opts.status ?? 200,
    statusText: opts.ok === false ? 'Error' : 'OK',
    json: async () => data,
  } as Response);
}

describe('SupabaseProvider', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('has correct name', () => {
    expect(provider.name).toBe('supabase');
  });

  it('has 5 checks (2 live, 3 coming_soon) and 0 actions', () => {
    expect(provider.checks).toHaveLength(5);
    expect(provider.checks.filter(c => c.status === 'live')).toHaveLength(2);
    expect(provider.checks.filter(c => c.status === 'coming_soon')).toHaveLength(3);
    expect(provider.actions).toHaveLength(0);
  });

  describe('fetchData', () => {
    it('fetches table row count', async () => {
      mockFetch([{ count: 1500 }]);
      const result = await provider.fetchData(creds, 'table.users.count');
      expect(result).toBe(1500);
    });

    it('returns 0 for empty table result', async () => {
      mockFetch([]);
      const result = await provider.fetchData(creds, 'table.users.count');
      expect(result).toBe(0);
    });

    it('rejects invalid table names (SQL injection prevention)', async () => {
      await expect(provider.fetchData(creds, 'table.users; DROP TABLE.count')).rejects.toThrow('Invalid table name');
    });

    it('rejects table names starting with numbers', async () => {
      await expect(provider.fetchData(creds, 'table.123abc.count')).rejects.toThrow('Invalid table name');
    });

    it('allows underscored table names', async () => {
      mockFetch([{ count: 42 }]);
      const result = await provider.fetchData(creds, 'table.user_profiles.count');
      expect(result).toBe(42);
    });

    it('fetches auth.users_count', async () => {
      mockFetch({ total: 250 });
      const result = await provider.fetchData(creds, 'auth.users_count');
      expect(result).toBe(250);
    });

    it('returns 0 when auth.users_count total is missing', async () => {
      mockFetch({});
      const result = await provider.fetchData(creds, 'auth.users_count');
      expect(result).toBe(0);
    });

    it('throws error for auth.users_count API failure', async () => {
      mockFetch({}, { ok: false, status: 401 });
      await expect(provider.fetchData(creds, 'auth.users_count')).rejects.toThrow('HTTP 401');
    });

    it('throws not-yet-available error for db.size', async () => {
      await expect(provider.fetchData(creds, 'db.size')).rejects.toThrow('not yet available for supabase');
    });

    it('throws not-yet-available error for storage.usage', async () => {
      await expect(provider.fetchData(creds, 'storage.usage')).rejects.toThrow('not yet available for supabase');
    });

    it('throws not-yet-available error for edge_functions.invocations', async () => {
      await expect(provider.fetchData(creds, 'edge_functions.invocations')).rejects.toThrow('not yet available for supabase');
    });

    it('throws on unsupported check', async () => {
      await expect(provider.fetchData(creds, 'unknown.check')).rejects.toThrow('Unsupported check');
    });
  });

  describe('executeAction', () => {
    it('returns error for any action', async () => {
      const result = await provider.executeAction(creds, 'anything', {});
      expect(result.success).toBe(false);
      expect(result.error).toContain('does not currently support actions');
    });
  });

  describe('validateCredentials', () => {
    it('returns valid for working credentials', async () => {
      mockFetch([]);
      const result = await provider.validateCredentials(creds);
      expect(result.valid).toBe(true);
    });

    it('returns invalid for failed API call', async () => {
      mockFetch({}, { ok: false, status: 401 });
      const result = await provider.validateCredentials(creds);
      expect(result.valid).toBe(false);
    });
  });
});

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { SupabaseProvider } from './supabase.provider';

const provider = new SupabaseProvider();
const creds = { projectUrl: 'https://abc.supabase.co', serviceRoleKey: 'test-key' };

describe('SupabaseProvider', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('has correct name', () => {
    expect(provider.name).toBe('supabase');
  });

  it('has 5 checks and 0 actions', () => {
    expect(provider.checks).toHaveLength(5);
    expect(provider.actions).toHaveLength(0);
  });

  describe('fetchData', () => {
    it('fetches table row count', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
        ok: true,
        json: async () => [{ count: 1500 }],
      } as Response);

      const result = await provider.fetchData(creds, 'table.users.count');
      expect(result).toBe(1500);
    });

    it('fetches auth.users_count', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
        ok: true,
        json: async () => ({ total: 250 }),
      } as Response);

      const result = await provider.fetchData(creds, 'auth.users_count');
      expect(result).toBe(250);
    });
  });

  describe('executeAction', () => {
    it('returns error for any action', async () => {
      const result = await provider.executeAction(creds, 'anything', {});
      expect(result.success).toBe(false);
    });
  });
});

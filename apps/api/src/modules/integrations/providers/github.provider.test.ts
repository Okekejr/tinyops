import { describe, it, expect, vi, beforeEach } from 'vitest';
import { GitHubProvider } from './github.provider';

const provider = new GitHubProvider();
const creds = { token: 'ghp_test123', repo: 'user/repo' };

describe('GitHubProvider', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('has correct name', () => {
    expect(provider.name).toBe('github');
  });

  it('has 6 checks and 3 actions', () => {
    expect(provider.checks).toHaveLength(6);
    expect(provider.actions).toHaveLength(3);
  });

  describe('fetchData', () => {
    it('fetches repo.open_issues', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
        ok: true,
        json: async () => ({ open_issues_count: 42 }),
      } as Response);

      const result = await provider.fetchData(creds, 'repo.open_issues');
      expect(result).toBe(42);
    });

    it('fetches actions.status', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
        ok: true,
        json: async () => ({ workflow_runs: [{ conclusion: 'success' }] }),
      } as Response);

      const result = await provider.fetchData(creds, 'actions.status');
      expect(result).toBe('success');
    });

    it('throws on unsupported check', async () => {
      await expect(provider.fetchData(creds, 'unknown.check')).rejects.toThrow('Unsupported check');
    });
  });

  describe('executeAction', () => {
    it('creates an issue', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
        ok: true,
        json: async () => ({ id: 1, number: 42 }),
      } as Response);

      const result = await provider.executeAction(creds, 'create_issue', {
        title: 'Test Issue',
        body: 'Body text',
      });
      expect(result.success).toBe(true);
    });

    it('returns error for unknown action', async () => {
      const result = await provider.executeAction(creds, 'unknown', {});
      expect(result.success).toBe(false);
    });
  });

  describe('validateCredentials', () => {
    it('returns true for valid token', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
        ok: true,
        json: async () => ({ login: 'user' }),
      } as Response);

      expect(await provider.validateCredentials(creds)).toBe(true);
    });

    it('returns false for invalid token', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
        ok: false,
        status: 401,
        statusText: 'Unauthorized',
        json: async () => ({}),
      } as Response);

      expect(await provider.validateCredentials(creds)).toBe(false);
    });
  });
});

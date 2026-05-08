import { describe, it, expect, vi, beforeEach } from 'vitest';
import { GitHubProvider } from './github.provider';

const provider = new GitHubProvider();
const creds = { token: 'ghp_test123', repo: 'user/repo' };
const credsNoRepo = { token: 'ghp_test123' };

function mockFetch(data: unknown, opts: { ok?: boolean; status?: number; headers?: Record<string, string> } = {}) {
  return vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
    ok: opts.ok ?? true,
    status: opts.status ?? 200,
    statusText: opts.ok === false ? 'Error' : 'OK',
    json: async () => data,
    headers: new Headers(opts.headers ?? { 'x-oauth-scopes': 'repo, user' }),
  } as Response);
}

describe('GitHubProvider', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('has correct name', () => {
    expect(provider.name).toBe('github');
  });

  it('has 10 checks and 4 actions', () => {
    expect(provider.checks).toHaveLength(10);
    expect(provider.actions).toHaveLength(4);
  });

  describe('fetchData', () => {
    it('fetches repo.open_issues using context.repo', async () => {
      mockFetch({ open_issues_count: 42 });
      const result = await provider.fetchData(credsNoRepo, 'repo.open_issues', { repo: 'org/other' });
      expect(result).toBe(42);
      expect(globalThis.fetch).toHaveBeenCalledWith(
        expect.stringContaining('repos/org/other'),
        expect.anything(),
      );
    });

    it('falls back to creds.repo when no context', async () => {
      mockFetch({ open_issues_count: 10 });
      const result = await provider.fetchData(creds, 'repo.open_issues');
      expect(result).toBe(10);
      expect(globalThis.fetch).toHaveBeenCalledWith(
        expect.stringContaining('repos/user/repo'),
        expect.anything(),
      );
    });

    it('throws when no repo available', async () => {
      await expect(provider.fetchData(credsNoRepo, 'repo.open_issues')).rejects.toThrow('No repository specified');
    });

    it('fetches repo.open_prs using Search API', async () => {
      const fetchSpy = mockFetch({ total_count: 7, incomplete_results: false, items: [] });
      const result = await provider.fetchData(creds, 'repo.open_prs');
      expect(result).toBe(7);
      expect(fetchSpy).toHaveBeenCalledWith(
        expect.stringContaining('search/issues'),
        expect.anything(),
      );
    });

    it('repo.open_prs encodes repo in search query', async () => {
      const fetchSpy = mockFetch({ total_count: 3, incomplete_results: false, items: [] });
      await provider.fetchData(credsNoRepo, 'repo.open_prs', { repo: 'org/my-repo' });
      const url = fetchSpy.mock.calls[0][0] as string;
      expect(url).toContain('repo:org%2Fmy-repo');
      expect(url).toContain('type:pr');
      expect(url).toContain('state:open');
    });

    it('repo.open_prs returns 0 when no open PRs', async () => {
      mockFetch({ total_count: 0, incomplete_results: false, items: [] });
      const result = await provider.fetchData(creds, 'repo.open_prs');
      expect(result).toBe(0);
    });

    it('repo.open_prs returns large counts correctly', async () => {
      mockFetch({ total_count: 150, incomplete_results: false, items: [] });
      const result = await provider.fetchData(creds, 'repo.open_prs');
      expect(result).toBe(150);
    });

    it('fetches actions.status', async () => {
      mockFetch({ workflow_runs: [{ conclusion: 'success' }] });
      const result = await provider.fetchData(creds, 'actions.status');
      expect(result).toBe('success');
    });

    it('throws on unsupported check', async () => {
      await expect(provider.fetchData(creds, 'unknown.check')).rejects.toThrow('Unsupported check');
    });

    it('returns structured error on 404', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
        ok: false,
        status: 404,
        statusText: 'Not Found',
        json: async () => ({}),
      } as Response);

      await expect(provider.fetchData(creds, 'repo.open_issues')).rejects.toThrow('not found or inaccessible');
    });
  });

  describe('executeAction', () => {
    it('creates an issue using context.repo', async () => {
      mockFetch({ id: 1, number: 42 });
      const result = await provider.executeAction(credsNoRepo, 'create_issue', {
        title: 'Test Issue',
        body: 'Body text',
      }, { repo: 'org/other' });
      expect(result.success).toBe(true);
      expect(globalThis.fetch).toHaveBeenCalledWith(
        expect.stringContaining('repos/org/other/issues'),
        expect.anything(),
      );
    });

    it('falls back to creds.repo', async () => {
      mockFetch({ id: 1, number: 42 });
      const result = await provider.executeAction(creds, 'create_issue', { title: 'Test' });
      expect(result.success).toBe(true);
    });

    it('returns error for unknown action', async () => {
      const result = await provider.executeAction(creds, 'unknown', {});
      expect(result.success).toBe(false);
    });

    it('returns structured error on 404', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
        ok: false,
        status: 404,
        statusText: 'Not Found',
        json: async () => ({}),
      } as Response);

      const result = await provider.executeAction(creds, 'create_issue', { title: 'Test' });
      expect(result.success).toBe(false);
      expect(result.error).toContain('not found or inaccessible');
    });
  });

  describe('validateCredentials', () => {
    it('returns valid with enriched creds for classic PAT with repo scope', async () => {
      mockFetch({ login: 'testuser', avatar_url: 'https://avatar.url' }, {
        headers: { 'x-oauth-scopes': 'repo, user' },
      });

      const result = await provider.validateCredentials(creds);
      expect(result.valid).toBe(true);
      expect(result.enriched._username).toBe('testuser');
      expect(result.enriched._avatarUrl).toBe('https://avatar.url');
      expect(result.enriched.token).toBe('ghp_test123');
    });

    it('throws when classic PAT lacks repo scope', async () => {
      mockFetch({ login: 'testuser' }, {
        headers: { 'x-oauth-scopes': 'user, read:org' },
      });

      await expect(provider.validateCredentials(creds)).rejects.toThrow('repo');
    });

    it('accepts public_repo scope', async () => {
      mockFetch({ login: 'testuser', avatar_url: '' }, {
        headers: { 'x-oauth-scopes': 'public_repo' },
      });

      const result = await provider.validateCredentials(creds);
      expect(result.valid).toBe(true);
    });

    it('handles fine-grained PAT (no x-oauth-scopes header) with repo access', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch');
      fetchSpy.mockResolvedValueOnce({
        ok: true,
        json: async () => ({ login: 'fguser', avatar_url: '' }),
        headers: new Headers({}),
      } as Response);
      fetchSpy.mockResolvedValueOnce({
        ok: true,
        json: async () => ([]),
      } as Response);

      const result = await provider.validateCredentials(creds);
      expect(result.valid).toBe(true);
      expect(result.enriched._username).toBe('fguser');
    });

    it('throws for fine-grained PAT without repo access', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch');
      fetchSpy.mockResolvedValueOnce({
        ok: true,
        json: async () => ({ login: 'fguser' }),
        headers: new Headers({}),
      } as Response);
      fetchSpy.mockResolvedValueOnce({
        ok: false,
        status: 403,
        statusText: 'Forbidden',
        json: async () => ({}),
      } as Response);

      await expect(provider.validateCredentials(creds)).rejects.toThrow('repository access');
    });

    it('returns invalid for bad token', async () => {
      mockFetch({}, { ok: false, status: 401 });

      const result = await provider.validateCredentials(creds);
      expect(result.valid).toBe(false);
    });
  });

  describe('listRepos', () => {
    it('returns formatted repo list', async () => {
      mockFetch([
        { id: 1, full_name: 'user/repo1', name: 'repo1', owner: { login: 'user', avatar_url: 'https://a.com' }, private: false, updated_at: '2026-01-01T00:00:00Z' },
        { id: 2, full_name: 'user/repo2', name: 'repo2', owner: { login: 'user', avatar_url: 'https://a.com' }, private: true, updated_at: '2026-01-02T00:00:00Z' },
      ]);

      const result = await provider.listRepos({ ...creds, _username: 'user' });
      expect(result.repos).toHaveLength(2);
      expect(result.repos[0]).toEqual({
        id: 1,
        fullName: 'user/repo1',
        name: 'repo1',
        owner: 'user',
        ownerAvatar: 'https://a.com',
        private: false,
        updatedAt: '2026-01-01T00:00:00Z',
      });
    });

    it('supports pagination', async () => {
      const thirtyRepos = Array.from({ length: 30 }, (_, i) => ({
        id: i, full_name: `user/r${i}`, name: `r${i}`,
        owner: { login: 'user', avatar_url: '' }, private: false, updated_at: '',
      }));
      mockFetch(thirtyRepos);

      const result = await provider.listRepos({ ...creds, _username: 'user' }, { page: 1, perPage: 30 });
      expect(result.repos).toHaveLength(30);
      expect(result.hasMore).toBe(true);
    });

    it('indicates no more when less than perPage returned', async () => {
      mockFetch([
        { id: 1, full_name: 'user/r1', name: 'r1', owner: { login: 'user', avatar_url: '' }, private: false, updated_at: '' },
      ]);

      const result = await provider.listRepos({ ...creds, _username: 'user' });
      expect(result.hasMore).toBe(false);
    });

    it('uses search API when search param provided', async () => {
      const fetchSpy = mockFetch({ items: [
        { id: 1, full_name: 'user/match', name: 'match', owner: { login: 'user', avatar_url: '' }, private: false, updated_at: '' },
      ]});

      await provider.listRepos({ ...creds, _username: 'user' }, { search: 'match' });
      expect(fetchSpy).toHaveBeenCalledWith(
        expect.stringContaining('search/repositories'),
        expect.anything(),
      );
    });

    it('fetches _username from /user when missing from legacy creds', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch');
      fetchSpy.mockResolvedValueOnce({
        ok: true,
        json: async () => ({ login: 'legacyuser' }),
      } as Response);
      fetchSpy.mockResolvedValueOnce({
        ok: true,
        json: async () => ([]),
      } as Response);

      const result = await provider.listRepos(creds);
      expect(result.repos).toHaveLength(0);
      expect(fetchSpy).toHaveBeenCalledTimes(2);
      expect(fetchSpy.mock.calls[0][0]).toContain('/user');
    });

    it('handles empty results', async () => {
      mockFetch([]);
      const result = await provider.listRepos({ ...creds, _username: 'user' });
      expect(result.repos).toHaveLength(0);
      expect(result.hasMore).toBe(false);
    });
  });
});

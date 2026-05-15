import { describe, it, expect, vi, beforeEach } from 'vitest';
import { VercelProvider } from './vercel.provider';

const provider = new VercelProvider();
const creds = { token: 'vercel_test_token' };
const teamCreds = { token: 'vercel_test_token', teamId: 'team_abc' };

function mockFetch(data: unknown, opts: { ok?: boolean; status?: number } = {}) {
  return vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
    ok: opts.ok ?? true,
    status: opts.status ?? 200,
    statusText: opts.ok === false ? 'Error' : 'OK',
    json: async () => data,
    text: async () => JSON.stringify(data),
  } as Response);
}

function mockFetchJsonl(lines: unknown[], opts: { ok?: boolean; status?: number } = {}) {
  const body = lines.map(l => JSON.stringify(l)).join('\n');
  return vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
    ok: opts.ok ?? true,
    status: opts.status ?? 200,
    statusText: opts.ok === false ? 'Error' : 'OK',
    text: async () => body,
    json: async () => lines,
  } as Response);
}

describe('VercelProvider', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('has correct name', () => {
    expect(provider.name).toBe('vercel');
  });

  it('has 8 checks and 2 actions', () => {
    expect(provider.checks).toHaveLength(8);
    expect(provider.actions).toHaveLength(2);
  });

  describe('fetchData', () => {
    it('returns 0 for billing.mtd without teamId', async () => {
      const result = await provider.fetchData(creds, 'billing.mtd');
      expect(result).toBe(0);
    });

    it('fetches billing.mtd by summing JSONL charges', async () => {
      mockFetchJsonl([
        { BilledCost: 10.50, ChargeCategory: 'Usage', ChargePeriodStart: '2026-05-01T00:00:00Z', ChargePeriodEnd: '2026-05-02T00:00:00Z' },
        { BilledCost: 5.25, ChargeCategory: 'Usage', ChargePeriodStart: '2026-05-02T00:00:00Z', ChargePeriodEnd: '2026-05-03T00:00:00Z' },
      ]);
      const result = await provider.fetchData(teamCreds, 'billing.mtd');
      expect(result).toBe(15.75);
    });

    it('fetches billing.projected extrapolates from mtd', async () => {
      mockFetchJsonl([
        { BilledCost: 15.00, ChargeCategory: 'Usage', ChargePeriodStart: '2026-05-01T00:00:00Z', ChargePeriodEnd: '2026-05-02T00:00:00Z' },
      ]);
      const result = await provider.fetchData(teamCreds, 'billing.projected');
      expect(typeof result).toBe('number');
      expect(result as number).toBeGreaterThan(0);
    });

    it('returns 0 for billing when API returns 404', async () => {
      mockFetchJsonl([], { ok: false, status: 404 });
      const result = await provider.fetchData(teamCreds, 'billing.mtd');
      expect(result).toBe(0);
    });

    it('fetches deployment.status', async () => {
      mockFetch({ deployments: [{ uid: 'dpl_1', state: 'READY' }] });
      const result = await provider.fetchData(creds, 'deployment.status');
      expect(result).toBe('READY');
    });

    it('returns unknown for empty deployments', async () => {
      mockFetch({ deployments: [] });
      const result = await provider.fetchData(creds, 'deployment.status');
      expect(result).toBe('unknown');
    });

    it('fetches deployment.domain', async () => {
      mockFetch({ deployments: [{ uid: 'dpl_1', url: 'my-app-abc123.vercel.app' }] });
      const result = await provider.fetchData(creds, 'deployment.domain');
      expect(result).toBe('my-app-abc123.vercel.app');
    });

    it('returns empty string for deployment.domain with no deployments', async () => {
      mockFetch({ deployments: [] });
      const result = await provider.fetchData(creds, 'deployment.domain');
      expect(result).toBe('');
    });

    it('returns 0 for usage.bandwidth without teamId', async () => {
      const result = await provider.fetchData(creds, 'usage.bandwidth');
      expect(result).toBe(0);
    });

    it('fetches usage.bandwidth from billing charges', async () => {
      mockFetchJsonl([
        { BilledCost: 1.00, ServiceName: 'Bandwidth', ConsumedQuantity: 2.5, ConsumedUnit: 'GB' },
        { BilledCost: 0.50, ServiceName: 'Bandwidth', ConsumedQuantity: 1.2, ConsumedUnit: 'GB' },
        { BilledCost: 3.00, ServiceName: 'Serverless Function Execution', ConsumedQuantity: 5000, ConsumedUnit: 'Invocations' },
      ]);
      const result = await provider.fetchData(teamCreds, 'usage.bandwidth');
      expect(result).toBe(3.7);
    });

    it('fetches usage.serverless_invocations from billing charges', async () => {
      mockFetchJsonl([
        { BilledCost: 1.00, ServiceName: 'Bandwidth', ConsumedQuantity: 2.5, ConsumedUnit: 'GB' },
        { BilledCost: 3.00, ServiceName: 'Serverless Function Execution', ConsumedQuantity: 5000, ConsumedUnit: 'Invocations' },
        { BilledCost: 1.50, ServiceName: 'Serverless Function Duration', ConsumedQuantity: 3000, ConsumedUnit: 'GB-Seconds' },
      ]);
      const result = await provider.fetchData(teamCreds, 'usage.serverless_invocations');
      expect(result).toBe(8000);
    });

    it('includes teamId in URL when present', async () => {
      const fetchSpy = mockFetch({ deployments: [{ uid: 'dpl_1', state: 'READY' }] });
      await provider.fetchData(teamCreds, 'deployment.status');
      expect(fetchSpy.mock.calls[0][0]).toContain('teamId=team_abc');
    });

    it('throws on unsupported check', async () => {
      await expect(provider.fetchData(creds, 'unknown.check')).rejects.toThrow('Unsupported check');
    });

    it('throws on API error', async () => {
      mockFetch({}, { ok: false, status: 500 });
      await expect(provider.fetchData(creds, 'deployment.status')).rejects.toThrow('HTTP 500');
    });
  });

  describe('executeAction', () => {
    it('redeploys successfully', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch');
      fetchSpy.mockResolvedValueOnce({
        ok: true, json: async () => ({ deployments: [{ uid: 'dpl_abc' }] }),
      } as Response);
      fetchSpy.mockResolvedValueOnce({
        ok: true, json: async () => ({ id: 'dpl_new' }),
      } as Response);

      const result = await provider.executeAction(creds, 'redeploy', {});
      expect(result.success).toBe(true);
    });

    it('redeploy returns error when no deployment found', async () => {
      mockFetch({ deployments: [] });
      const result = await provider.executeAction(creds, 'redeploy', {});
      expect(result.success).toBe(false);
      expect(result.error).toContain('No deployment found');
    });

    it('rollback redeploys the previous deployment via /v13/deployments', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch');
      fetchSpy.mockResolvedValueOnce({
        ok: true, json: async () => ({ deployments: [{ uid: 'dpl_current' }, { uid: 'dpl_previous' }] }),
      } as Response);
      fetchSpy.mockResolvedValueOnce({
        ok: true, json: async () => ({ id: 'dpl_rollback' }),
      } as Response);

      const result = await provider.executeAction(creds, 'rollback', { project: 'my-app' });
      expect(result.success).toBe(true);
      expect(fetchSpy.mock.calls[1][0]).toContain('/v13/deployments');
    });

    it('rollback returns error when no previous deployment', async () => {
      mockFetch({ deployments: [{ uid: 'dpl_only' }] });
      const result = await provider.executeAction(creds, 'rollback', { project: 'my-app' });
      expect(result.success).toBe(false);
      expect(result.error).toContain('Only one deployment exists');
    });

    it('rollback returns error when project param is missing', async () => {
      const result = await provider.executeAction(creds, 'rollback', {});
      expect(result.success).toBe(false);
      expect(result.error).toContain('Project name is required');
    });

    it('rollback filters by project name', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch');
      fetchSpy.mockResolvedValueOnce({
        ok: true, json: async () => ({ deployments: [{ uid: 'a' }, { uid: 'b' }] }),
      } as Response);
      fetchSpy.mockResolvedValueOnce({
        ok: true, json: async () => ({ id: 'new' }),
      } as Response);

      await provider.executeAction(creds, 'rollback', { project: 'my-app' });
      expect(fetchSpy.mock.calls[0][0]).toContain('projectId=my-app');
    });

    it('returns error for unknown action', async () => {
      const result = await provider.executeAction(creds, 'unknown', {});
      expect(result.success).toBe(false);
      expect(result.error).toContain('Unknown action');
    });
  });

  describe('validateCredentials', () => {
    it('returns true for valid token', async () => {
      mockFetch({ user: { uid: 'u1' } });
      const result = await provider.validateCredentials(creds);
      expect(result.valid).toBe(true);
    });

    it('returns false for invalid token', async () => {
      mockFetch({}, { ok: false, status: 401 });
      const result = await provider.validateCredentials(creds);
      expect(result.valid).toBe(false);
    });
  });
});

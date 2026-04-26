import { describe, it, expect, vi, beforeEach } from 'vitest';
import { VercelProvider } from './vercel.provider';

const provider = new VercelProvider();
const creds = { token: 'vercel_test_token' };

describe('VercelProvider', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('has correct name', () => {
    expect(provider.name).toBe('vercel');
  });

  it('has 6 checks and 2 actions', () => {
    expect(provider.checks).toHaveLength(6);
    expect(provider.actions).toHaveLength(2);
  });

  describe('fetchData', () => {
    it('fetches deployment.status', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
        ok: true,
        json: async () => ({ deployments: [{ state: 'READY' }] }),
      } as Response);

      const result = await provider.fetchData(creds, 'deployment.status');
      expect(result).toBe('READY');
    });

    it('returns unknown for empty deployments', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
        ok: true,
        json: async () => ({ deployments: [] }),
      } as Response);

      const result = await provider.fetchData(creds, 'deployment.status');
      expect(result).toBe('unknown');
    });
  });

  describe('validateCredentials', () => {
    it('returns true for valid token', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
        ok: true,
        json: async () => ({ user: { uid: 'u1' } }),
      } as Response);

      const result = await provider.validateCredentials(creds);
      expect(result.valid).toBe(true);
    });
  });
});

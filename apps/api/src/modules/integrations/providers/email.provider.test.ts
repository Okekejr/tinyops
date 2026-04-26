import { describe, it, expect, vi, beforeEach } from 'vitest';
import { EmailProvider } from './email.provider';

const provider = new EmailProvider();

function mockFetch(data: unknown, opts: { ok?: boolean; status?: number } = {}) {
  return vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
    ok: opts.ok ?? true,
    status: opts.status ?? 200,
    statusText: opts.ok === false ? 'Error' : 'OK',
    json: async () => data,
  } as Response);
}

describe('EmailProvider', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it('has correct name', () => {
    expect(provider.name).toBe('email');
  });

  it('has 0 checks and 1 action', () => {
    expect(provider.checks).toHaveLength(0);
    expect(provider.actions).toHaveLength(1);
  });

  it('throws on fetchData', async () => {
    await expect(provider.fetchData({}, 'anything')).rejects.toThrow('does not support checks');
  });

  describe('executeAction', () => {
    it('sends email when API key is set', async () => {
      vi.stubEnv('EMAIL_API_KEY', 'test-key');
      mockFetch({ id: 'msg_123' });

      const result = await provider.executeAction({}, 'send', {
        to: 'user@test.com',
        subject: 'Test',
        body: 'Hello',
      });
      expect(result.success).toBe(true);
      expect(result.data).toEqual({ sent: true, to: 'user@test.com' });
    });

    it('fails when API key missing', async () => {
      vi.stubEnv('EMAIL_API_KEY', '');
      const result = await provider.executeAction({}, 'send', {
        to: 'user@test.com',
        subject: 'Test',
        body: 'Hello',
      });
      expect(result.success).toBe(false);
      expect(result.error).toContain('not configured');
    });

    it('handles Resend API failure', async () => {
      vi.stubEnv('EMAIL_API_KEY', 'test-key');
      mockFetch({}, { ok: false, status: 500 });

      const result = await provider.executeAction({}, 'send', {
        to: 'user@test.com',
        subject: 'Test',
        body: 'Hello',
      });
      expect(result.success).toBe(false);
      expect(result.error).toContain('Email send failed');
    });

    it('handles rate limiting from Resend', async () => {
      vi.stubEnv('EMAIL_API_KEY', 'test-key');
      mockFetch({}, { ok: false, status: 429 });

      const result = await provider.executeAction({}, 'send', {
        to: 'user@test.com',
        subject: 'Test',
        body: 'Hello',
      });
      expect(result.success).toBe(false);
      expect(result.error).toContain('Email send failed');
    });

    it('returns error for unknown action', async () => {
      const result = await provider.executeAction({}, 'unknown', {});
      expect(result.success).toBe(false);
    });
  });

  describe('validateCredentials', () => {
    it('returns valid when EMAIL_API_KEY is set', async () => {
      vi.stubEnv('EMAIL_API_KEY', 'test-key');
      const result = await provider.validateCredentials({});
      expect(result.valid).toBe(true);
    });

    it('returns invalid when EMAIL_API_KEY is missing', async () => {
      vi.stubEnv('EMAIL_API_KEY', '');
      const result = await provider.validateCredentials({});
      expect(result.valid).toBe(false);
    });

    it('returns invalid when EMAIL_API_KEY is undefined', async () => {
      delete process.env.EMAIL_API_KEY;
      const result = await provider.validateCredentials({});
      expect(result.valid).toBe(false);
    });
  });
});

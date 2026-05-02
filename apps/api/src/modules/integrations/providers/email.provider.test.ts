import { describe, it, expect, vi, beforeEach } from 'vitest';
vi.stubEnv('FRONTEND_URL', 'https://app.tinyops.cc');
import { EmailProvider } from './email.provider';

const provider = new EmailProvider();

describe('EmailProvider', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    vi.stubEnv('FRONTEND_URL', 'https://app.tinyops.cc');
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
      vi.stubEnv('RESEND_API_KEY', 're_test_key');
      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: 'msg_123' }),
      } as Response);

      const result = await provider.executeAction({}, 'send', {
        to: 'user@test.com',
        subject: 'Test',
        body: 'Hello',
      });
      expect(result.success).toBe(true);
      expect(result.data).toEqual({ sent: true, to: 'user@test.com' });
    });

    it('fails when API key missing', async () => {
      vi.stubEnv('RESEND_API_KEY', '');
      vi.stubEnv('EMAIL_API_KEY', '');
      const result = await provider.executeAction({}, 'send', {
        to: 'user@test.com',
        subject: 'Test',
        body: 'Hello',
      });
      expect(result.success).toBe(false);
      expect(result.error).toContain('Email send failed');
    });

    it('handles Resend API failure', async () => {
      vi.stubEnv('RESEND_API_KEY', 're_test_key');
      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
        ok: false,
        status: 500,
        statusText: 'Error',
        json: async () => ({ message: 'Internal server error' }),
      } as Response);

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

    it('uses ruleName when provided', async () => {
      vi.stubEnv('RESEND_API_KEY', 're_test_key');
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: 'msg_456' }),
      } as Response);

      const result = await provider.executeAction({}, 'send', {
        to: 'user@test.com',
        subject: 'Build failed',
        body: 'Deployment crashed',
        ruleName: 'Deploy monitor',
        orgName: 'Acme Corp',
      });
      expect(result.success).toBe(true);
    });
  });

  describe('validateCredentials', () => {
    it('returns valid when RESEND_API_KEY is set', async () => {
      vi.stubEnv('RESEND_API_KEY', 're_test_key');
      const result = await provider.validateCredentials({});
      expect(result.valid).toBe(true);
    });

    it('returns valid when EMAIL_API_KEY is set', async () => {
      vi.stubEnv('EMAIL_API_KEY', 'test-key');
      const result = await provider.validateCredentials({});
      expect(result.valid).toBe(true);
    });

    it('returns invalid when no API key is set', async () => {
      vi.stubEnv('RESEND_API_KEY', '');
      vi.stubEnv('EMAIL_API_KEY', '');
      const result = await provider.validateCredentials({});
      expect(result.valid).toBe(false);
    });
  });
});

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { EmailProvider } from './email.provider';

const provider = new EmailProvider();

describe('EmailProvider', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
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
      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
        ok: true,
        json: async () => ({ id: 'msg_123' }),
      } as Response);

      const result = await provider.executeAction({}, 'send', {
        to: 'user@test.com',
        subject: 'Test',
        body: 'Hello',
      });
      expect(result.success).toBe(true);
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

    it('returns error for unknown action', async () => {
      const result = await provider.executeAction({}, 'unknown', {});
      expect(result.success).toBe(false);
    });
  });

  describe('validateCredentials', () => {
    it('always returns valid (built-in provider)', async () => {
      const result = await provider.validateCredentials({});
      expect(result.valid).toBe(true);
    });
  });
});

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { SlackProvider } from './slack.provider';

const provider = new SlackProvider();
const creds = { botToken: 'xoxb-test-token' };

describe('SlackProvider', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('has correct name', () => {
    expect(provider.name).toBe('slack');
  });

  it('has 1 check and 3 actions', () => {
    expect(provider.checks).toHaveLength(1);
    expect(provider.actions).toHaveLength(3);
  });

  describe('executeAction', () => {
    it('sends a message', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
        ok: true,
        json: async () => ({ ok: true, ts: '123.456' }),
      } as Response);

      const result = await provider.executeAction(creds, 'send_message', {
        channel: '#alerts',
        message: 'Test alert',
      });
      expect(result.success).toBe(true);
    });

    it('handles Slack API error', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
        ok: true,
        json: async () => ({ ok: false, error: 'channel_not_found' }),
      } as Response);

      const result = await provider.executeAction(creds, 'send_message', {
        channel: '#nonexistent',
        message: 'Test',
      });
      expect(result.success).toBe(false);
      expect(result.error).toBe('channel_not_found');
    });
  });

  describe('validateCredentials', () => {
    it('returns true for valid token', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
        ok: true,
        json: async () => ({ ok: true, user: 'bot' }),
      } as Response);

      const result = await provider.validateCredentials(creds);
      expect(result.valid).toBe(true);
    });
  });
});

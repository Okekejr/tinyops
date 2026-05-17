import { describe, it, expect, vi, beforeEach } from 'vitest';
import { SlackProvider } from './slack.provider';

const provider = new SlackProvider();
const creds = { botToken: 'xoxb-test-token' };

function mockFetch(data: unknown, opts: { ok?: boolean; status?: number } = {}) {
  return vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
    ok: opts.ok ?? true,
    status: opts.status ?? 200,
    statusText: opts.ok === false ? 'Error' : 'OK',
    json: async () => data,
  } as Response);
}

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

  describe('fetchData', () => {
    it('fetches channel.member_count for a specific channel', async () => {
      mockFetch({ ok: true, channel: { num_members: 42 } });
      const result = await provider.fetchData(creds, 'channel.member_count', { channel: 'C123456' });
      expect(result).toBe(42);
    });

    it('returns 0 when num_members is missing', async () => {
      mockFetch({ ok: true, channel: {} });
      const result = await provider.fetchData(creds, 'channel.member_count', { channel: 'C123456' });
      expect(result).toBe(0);
    });

    it('throws when no channel ID provided', async () => {
      await expect(provider.fetchData(creds, 'channel.member_count')).rejects.toThrow(
        'channel.member_count requires a channel parameter',
      );
    });

    it('throws when channel context is empty', async () => {
      await expect(provider.fetchData(creds, 'channel.member_count', {})).rejects.toThrow(
        'channel.member_count requires a channel parameter',
      );
    });

    it('handles Slack API error response', async () => {
      mockFetch({ ok: false, error: 'channel_not_found' });
      await expect(
        provider.fetchData(creds, 'channel.member_count', { channel: 'C_INVALID' }),
      ).rejects.toThrow('channel_not_found');
    });

    it('encodes channel ID in URL with include_num_members', async () => {
      const fetchSpy = mockFetch({ ok: true, channel: { num_members: 5 } });
      await provider.fetchData(creds, 'channel.member_count', { channel: 'C123' });
      expect(fetchSpy.mock.calls[0][0]).toContain('channel=C123');
      expect(fetchSpy.mock.calls[0][0]).toContain('include_num_members=true');
    });

    it('throws on unsupported check', async () => {
      await expect(provider.fetchData(creds, 'unknown.check')).rejects.toThrow('Unsupported check');
    });
  });

  describe('executeAction', () => {
    it('sends a message successfully and strips # from channel', async () => {
      mockFetch({ ok: true, ts: '123.456' });
      const result = await provider.executeAction(creds, 'send_message', {
        channel: '#alerts',
        message: 'Test alert',
      });
      expect(result.success).toBe(true);
      expect(result.data).toEqual({ sent: true, channel: 'alerts' });
    });

    it('sends to channel without # prefix unchanged', async () => {
      const spy = mockFetch({ ok: true });
      const result = await provider.executeAction(creds, 'send_message', {
        channel: 'dev-alerts',
        message: 'Test',
      });
      expect(result.success).toBe(true);
      expect(result.data).toEqual({ sent: true, channel: 'dev-alerts' });
      const body = JSON.parse(spy.mock.calls[0][1].body);
      expect(body.channel).toBe('dev-alerts');
    });

    it('handles send_message Slack API error', async () => {
      mockFetch({ ok: false, error: 'channel_not_found' });
      const result = await provider.executeAction(creds, 'send_message', {
        channel: '#nonexistent',
        message: 'Test',
      });
      expect(result.success).toBe(false);
      expect(result.error).toBe('channel_not_found');
    });

    it('sends a DM successfully', async () => {
      mockFetch({ ok: true });
      const result = await provider.executeAction(creds, 'send_dm', {
        user: 'U12345',
        message: 'Hello',
      });
      expect(result.success).toBe(true);
      expect(result.data).toEqual({ sent: true, user: 'U12345' });
    });

    it('handles send_dm error for invalid user', async () => {
      mockFetch({ ok: false, error: 'user_not_found' });
      const result = await provider.executeAction(creds, 'send_dm', {
        user: 'U_INVALID',
        message: 'Test',
      });
      expect(result.success).toBe(false);
      expect(result.error).toBe('user_not_found');
    });

    it('uploads a file successfully', async () => {
      const spy = vi.spyOn(globalThis, 'fetch');
      // Step 1: getUploadURLExternal
      spy.mockResolvedValueOnce({
        ok: true, status: 200, statusText: 'OK',
        json: async () => ({ ok: true, upload_url: 'https://files.slack.com/upload/v1/abc', file_id: 'F123' }),
      } as Response);
      // Step 2: raw upload
      spy.mockResolvedValueOnce({
        ok: true, status: 200, statusText: 'OK',
        json: async () => ({}),
      } as Response);
      // Step 3: completeUploadExternal
      spy.mockResolvedValueOnce({
        ok: true, status: 200, statusText: 'OK',
        json: async () => ({ ok: true }),
      } as Response);
      const result = await provider.executeAction(creds, 'upload_file', {
        channel: '#dev',
        content: 'file content',
        filename: 'report.txt',
      });
      expect(result.success).toBe(true);
      expect(result.data).toEqual({ uploaded: true, fileId: 'F123' });
    });

    it('handles upload_file error', async () => {
      mockFetch({ ok: false, error: 'not_in_channel' });
      const result = await provider.executeAction(creds, 'upload_file', {
        channel: '#private',
        content: 'data',
        filename: 'file.txt',
      });
      expect(result.success).toBe(false);
      expect(result.error).toBe('not_in_channel');
    });

    it('returns error for unknown action', async () => {
      const result = await provider.executeAction(creds, 'unknown', {});
      expect(result.success).toBe(false);
      expect(result.error).toContain('Unknown action');
    });
  });

  describe('validateCredentials', () => {
    it('returns true for valid token', async () => {
      mockFetch({ ok: true, user: 'bot' });
      const result = await provider.validateCredentials(creds);
      expect(result.valid).toBe(true);
    });

    it('returns false when Slack API says not ok', async () => {
      mockFetch({ ok: false, error: 'invalid_auth' });
      const result = await provider.validateCredentials(creds);
      expect(result.valid).toBe(false);
    });

    it('returns false on network error', async () => {
      vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new Error('Network error'));
      const result = await provider.validateCredentials(creds);
      expect(result.valid).toBe(false);
    });
  });
});

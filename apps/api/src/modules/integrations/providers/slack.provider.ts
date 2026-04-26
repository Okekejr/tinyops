import { BaseProvider } from '../base.provider';
import type { IntegrationCredentials, ProviderCheck, ProviderAction, ActionResult, ValidateCredentialsResult } from '@tinyops/shared';

export class SlackProvider extends BaseProvider {
  readonly name = 'slack';

  readonly checks: ProviderCheck[] = [
    { name: 'channel.member_count', description: 'Members in a specific channel (requires channel ID)', returnType: 'number' },
  ];

  readonly actions: ProviderAction[] = [
    { name: 'send_message', description: 'Post message to channel', params: [
      { name: 'channel', description: 'Channel name or ID', type: 'string', required: true },
      { name: 'message', description: 'Message text', type: 'string', required: true },
    ]},
    { name: 'send_dm', description: 'Send direct message', params: [
      { name: 'user', description: 'User ID', type: 'string', required: true },
      { name: 'message', description: 'Message text', type: 'string', required: true },
    ]},
    { name: 'upload_file', description: 'Upload file to channel', params: [
      { name: 'channel', description: 'Channel name or ID', type: 'string', required: true },
      { name: 'content', description: 'File content', type: 'string', required: true },
      { name: 'filename', description: 'File name', type: 'string', required: true },
    ]},
  ];

  private headers(creds: IntegrationCredentials): Record<string, string> {
    return { Authorization: `Bearer ${creds.botToken}` };
  }

  async fetchData(creds: IntegrationCredentials, check: string, _context?: { repo?: string; channel?: string }): Promise<unknown> {
    const h = this.headers(creds);

    switch (check) {
      case 'channel.member_count': {
        const channelId = _context?.channel;
        if (!channelId) {
          throw new Error('channel.member_count requires a channel parameter. Specify the channel ID in the rule condition.');
        }
        const data = await this.httpGet(
          `https://slack.com/api/conversations.info?channel=${encodeURIComponent(channelId)}&include_num_members=true`,
          h,
        ) as { ok: boolean; channel?: { num_members: number }; error?: string };
        if (!data.ok) throw new Error(data.error ?? 'Failed to fetch channel info');
        return data.channel?.num_members ?? 0;
      }
      default:
        throw new Error(`Unsupported check: ${check}`);
    }
  }

  async executeAction(creds: IntegrationCredentials, method: string, params: Record<string, unknown>, _context?: { repo?: string }): Promise<ActionResult> {
    const h = this.headers(creds);

    switch (method) {
      case 'send_message': {
        const data = await this.httpPost('https://slack.com/api/chat.postMessage', {
          channel: params.channel,
          text: params.message,
        }, h) as { ok: boolean; error?: string };
        return data.ok
          ? { success: true, data: { sent: true, channel: params.channel } }
          : { success: false, error: data.error ?? 'Slack API error' };
      }
      case 'send_dm': {
        const data = await this.httpPost('https://slack.com/api/chat.postMessage', {
          channel: params.user,
          text: params.message,
        }, h) as { ok: boolean; error?: string };
        return data.ok
          ? { success: true, data: { sent: true, user: params.user } }
          : { success: false, error: data.error ?? 'Slack API error' };
      }
      case 'upload_file': {
        const data = await this.httpPost('https://slack.com/api/files.upload', {
          channels: params.channel,
          content: params.content,
          filename: params.filename,
        }, h) as { ok: boolean; error?: string };
        return data.ok
          ? { success: true, data: { uploaded: true } }
          : { success: false, error: data.error ?? 'Slack API error' };
      }
      default:
        return { success: false, error: `Unknown action: ${method}` };
    }
  }

  async validateCredentials(creds: IntegrationCredentials): Promise<ValidateCredentialsResult> {
    try {
      const data = await this.httpGet('https://slack.com/api/auth.test', this.headers(creds)) as { ok: boolean };
      return { valid: data.ok === true, enriched: creds };
    } catch {
      return { valid: false, enriched: creds };
    }
  }
}

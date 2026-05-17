import { BaseProvider } from '../base.provider';
import type { IntegrationCredentials, ProviderCheck, ProviderAction, ActionResult, ValidateCredentialsResult } from '@tinyops/shared';
import { appConfig } from '../../../common/app-config';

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
        const channel = String(params.channel ?? '').replace(/^#/, '');
        const data = await this.httpPost('https://slack.com/api/chat.postMessage', {
          channel,
          text: params.message,
        }, h) as { ok: boolean; error?: string };
        return data.ok
          ? { success: true, data: { sent: true, channel } }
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
        const content = String(params.content ?? '');
        const urlRes = await this.httpPost('https://slack.com/api/files.getUploadURLExternal', {
          filename: params.filename,
          length: Buffer.byteLength(content, 'utf8'),
        }, h) as { ok: boolean; upload_url?: string; file_id?: string; error?: string };

        if (!urlRes.ok || !urlRes.upload_url || !urlRes.file_id) {
          return { success: false, error: urlRes.error ?? 'Failed to get upload URL' };
        }

        const uploadController = new AbortController();
        const uploadTimeout = setTimeout(() => uploadController.abort(), appConfig.http.fileUploadTimeoutMs);
        try {
          const uploadRes = await fetch(urlRes.upload_url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/octet-stream' },
            body: Buffer.from(content, 'utf8'),
            signal: uploadController.signal,
          });
          if (!uploadRes.ok) {
            return { success: false, error: `Upload failed: HTTP ${uploadRes.status}` };
          }
        } catch (err) {
          if (err instanceof Error && err.name === 'AbortError') {
            return { success: false, error: 'Upload timed out after 30s' };
          }
          throw err;
        } finally {
          clearTimeout(uploadTimeout);
        }

        const completeRes = await this.httpPost('https://slack.com/api/files.completeUploadExternal', {
          files: [{ id: urlRes.file_id }],
          channel_id: String(params.channel ?? '').replace(/^#/, ''),
        }, h) as { ok: boolean; error?: string };

        return completeRes.ok
          ? { success: true, data: { uploaded: true, fileId: urlRes.file_id } }
          : { success: false, error: completeRes.error ?? 'Failed to complete upload' };
      }
      default:
        return { success: false, error: `Unknown action: ${method}` };
    }
  }

  async validateCredentials(creds: IntegrationCredentials): Promise<ValidateCredentialsResult> {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 10_000);
      try {
        const res = await fetch('https://slack.com/api/auth.test', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            Authorization: `Bearer ${creds.botToken}`,
          },
          body: '',
          signal: controller.signal,
        });
        const data = (await res.json()) as { ok: boolean };
        return { valid: data.ok === true, enriched: creds };
      } finally {
        clearTimeout(timer);
      }
    } catch {
      return { valid: false, enriched: creds };
    }
  }
}

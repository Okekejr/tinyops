import { BaseProvider } from '../base.provider';
import type { IntegrationCredentials, ProviderCheck, ProviderAction, ActionResult, ValidateCredentialsResult } from '@tinyops/shared';

export class EmailProvider extends BaseProvider {
  readonly name = 'email';

  readonly checks: ProviderCheck[] = [];

  readonly actions: ProviderAction[] = [
    { name: 'send', description: 'Send email', params: [
      { name: 'to', description: 'Recipient email', type: 'string', required: true },
      { name: 'subject', description: 'Email subject', type: 'string', required: true },
      { name: 'body', description: 'Email body', type: 'string', required: true },
    ]},
  ];

  async fetchData(_creds: IntegrationCredentials, check: string, _context?: { repo?: string }): Promise<unknown> {
    throw new Error(`Email provider does not support checks. Received: ${check}`);
  }

  async executeAction(_creds: IntegrationCredentials, method: string, params: Record<string, unknown>, _context?: { repo?: string }): Promise<ActionResult> {
    if (method !== 'send') {
      return { success: false, error: `Unknown action: ${method}` };
    }

    const apiKey = process.env.RESEND_API_KEY ?? process.env.EMAIL_API_KEY;
    const from = process.env.EMAIL_FROM ?? 'TinyOps <noreply@tinyops.cc>';

    if (!apiKey) {
      return { success: false, error: 'Email service not configured (missing RESEND_API_KEY)' };
    }

    try {
      await this.httpPost(
        'https://api.resend.com/emails',
        {
          from,
          to: params.to,
          subject: params.subject,
          text: params.body,
        },
        { Authorization: `Bearer ${apiKey}` },
      );
      return { success: true, data: { sent: true, to: params.to } };
    } catch (error) {
      return { success: false, error: `Email send failed: ${(error as Error).message}` };
    }
  }

  async validateCredentials(_creds: IntegrationCredentials): Promise<ValidateCredentialsResult> {
    // Built-in provider: validity depends on server-side EMAIL_API_KEY, not user credentials
    const apiKey = process.env.RESEND_API_KEY ?? process.env.EMAIL_API_KEY;
    return { valid: !!apiKey, enriched: _creds };
  }
}

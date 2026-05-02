import { BaseProvider } from '../base.provider';
import { sendTemplateEmail } from '@tinyops/email';
import type { IntegrationCredentials, ProviderCheck, ProviderAction, ActionResult, ValidateCredentialsResult } from '@tinyops/shared';
import { appConfig } from '../../../common/app-config';

export class EmailProvider extends BaseProvider {
  readonly name = 'email';

  readonly checks: ProviderCheck[] = [];

  readonly actions: ProviderAction[] = [
    { name: 'send', description: 'Send email', params: [
      { name: 'to', description: 'Recipient email', type: 'string', required: true },
      { name: 'subject', description: 'Email subject', type: 'string', required: true },
      { name: 'body', description: 'Email body', type: 'string', required: true },
      { name: 'ruleName', description: 'Rule name', type: 'string', required: false },
      { name: 'repoName', description: 'Repository name', type: 'string', required: false },
      { name: 'executionUrl', description: 'Execution detail URL', type: 'string', required: false },
      { name: 'orgName', description: 'Organization name', type: 'string', required: false },
    ]},
  ];

  async fetchData(_creds: IntegrationCredentials, check: string, _context?: { repo?: string }): Promise<unknown> {
    throw new Error(`Email provider does not support checks. Received: ${check}`);
  }

  async executeAction(_creds: IntegrationCredentials, method: string, params: Record<string, unknown>, _context?: { repo?: string }): Promise<ActionResult> {
    if (method !== 'send') {
      return { success: false, error: `Unknown action: ${method}` };
    }

    try {
      await sendTemplateEmail({
        to: params.to as string,
        subject: params.subject as string,
        templateId: 'rule-execution',
        data: {
          ruleName: (params.ruleName as string) || (params.subject as string),
          body: params.body as string,
          firedAt: new Date().toLocaleString('en-US', {
            dateStyle: 'medium',
            timeStyle: 'short',
          }),
          repoName: params.repoName as string | undefined,
          executionUrl: params.executionUrl as string | undefined,
          orgName: (params.orgName as string) || 'Your team',
          appUrl: appConfig.frontendUrl,
        },
      });
      return { success: true, data: { sent: true, to: params.to } };
    } catch (error) {
      return { success: false, error: `Email send failed: ${(error as Error).message}` };
    }
  }

  async validateCredentials(_creds: IntegrationCredentials): Promise<ValidateCredentialsResult> {
    const apiKey = process.env.RESEND_API_KEY ?? process.env.EMAIL_API_KEY;
    return { valid: !!apiKey, enriched: _creds };
  }
}

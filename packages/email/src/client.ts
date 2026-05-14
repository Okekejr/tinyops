import { createElement } from 'react';
import { Resend } from 'resend';
import { render } from '@react-email/render';
import type { ReactElement } from 'react';

let resendInstance: Resend | null = null;
function getResend(): Resend {
  const key = process.env.RESEND_API_KEY ?? process.env.EMAIL_API_KEY;
  if (!key) throw new Error('RESEND_API_KEY is not configured');
  if (!resendInstance) {
    resendInstance = new Resend(key);
  }
  return resendInstance;
}

export interface SendEmailOptions {
  to: string;
  subject: string;
  react: ReactElement;
  unsubscribeUrl?: string | null;
  idempotencyKey?: string;
  tags?: Array<{ name: string; value: string }>;
}

export interface SendTemplateEmailOptions {
  to: string;
  subject: string;
  templateId: string;
  data: Record<string, unknown>;
  unsubscribeUrl?: string | null;
  idempotencyKey?: string;
  tags?: Array<{ name: string; value: string }>;
}

export async function sendEmail({
  to,
  subject,
  react,
  unsubscribeUrl,
  idempotencyKey,
  tags,
}: SendEmailOptions): Promise<{ id?: string; skipped?: boolean }> {
  if (process.env.EMAIL_ENABLED === 'false') {
    return { skipped: true };
  }

  const resend = getResend();
  const from = process.env.EMAIL_FROM ?? 'TinyOps <noreply@tinyops.cc>';
  const html = await render(react);
  const plainText = await render(react, { plainText: true });

  const headers: Record<string, string> = {};
  if (unsubscribeUrl) {
    headers['List-Unsubscribe'] = `<${unsubscribeUrl}>`;
    headers['List-Unsubscribe-Post'] = 'List-Unsubscribe=One-Click';
  }
  if (idempotencyKey) {
    headers['Idempotency-Key'] = idempotencyKey;
  }

  const { data, error } = await resend.emails.send({
    from,
    to,
    subject,
    html,
    text: plainText,
    headers: Object.keys(headers).length > 0 ? headers : undefined,
    tags,
  });

  if (error) {
    throw new Error(`Resend error: ${error.message}`);
  }

  return { id: data?.id };
}

export async function sendTemplateEmail({
  to,
  subject,
  templateId,
  data,
  unsubscribeUrl,
  idempotencyKey,
  tags,
}: SendTemplateEmailOptions): Promise<{ id?: string; skipped?: boolean }> {
  const { templates } = await import('./index');
  const template = templates[templateId];
  if (!template) {
    throw new Error(`Unknown email template: ${templateId}`);
  }

  const element = createElement(template.component, data);

  return sendEmail({
    to,
    subject,
    react: element,
    unsubscribeUrl,
    idempotencyKey,
    tags,
  });
}

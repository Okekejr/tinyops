'use client';

import { Webhook, AlertTriangle } from 'lucide-react';
import { CopyButton } from '@/components/ui/copy-button';
import { getWebhookUrl } from '@/lib/api-client';

interface WebhookEmptyStateProps {
  variant: 'never_received' | 'never_fired' | 'stopped_receiving';
  ruleId: string;
  webhookSecret: string;
  lastReceivedAt?: string | null;
}

function formatDate(dateStr: string): string {
  return new Date(dateStr).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function WebhookEmptyState({ variant, ruleId, webhookSecret, lastReceivedAt }: WebhookEmptyStateProps) {
  const webhookUrl = getWebhookUrl(ruleId);

  if (variant === 'never_received') {
    return (
      <div className="flex flex-col items-center py-12 text-center">
        <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-accent/10 mb-4">
          <Webhook className="h-6 w-6 text-accent" />
        </div>
        <h3 className="text-sm font-semibold text-content-primary mb-1">Waiting for your first webhook</h3>
        <p className="text-xs text-content-tertiary max-w-sm mb-6">
          Your webhook URL is ready. Send a POST request to start receiving events.
        </p>
        <div className="flex items-center gap-2 mb-6">
          <CopyButton value={webhookUrl} label="Copy webhook URL" />
          <CopyButton
            value={`curl -X POST ${webhookUrl} -H "Content-Type: application/json" -H "X-Webhook-Secret: ${webhookSecret}" -d '{"event": "test"}'`}
            label="Copy cURL command"
          />
        </div>
        <ol className="text-left text-xs text-content-tertiary space-y-1.5 list-decimal list-inside">
          <li>Copy the webhook URL above</li>
          <li>Paste it in your service&apos;s webhook settings</li>
          <li>Send a test event</li>
          <li>Come back here to see it arrive</li>
        </ol>
      </div>
    );
  }

  if (variant === 'never_fired') {
    return (
      <div className="flex flex-col items-center py-12 text-center">
        <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-warning/10 mb-4">
          <Webhook className="h-6 w-6 text-warning" />
        </div>
        <h3 className="text-sm font-semibold text-content-primary mb-1">Receiving webhooks, but conditions haven&apos;t matched yet</h3>
        <p className="text-xs text-content-tertiary max-w-sm mb-4">
          Check that your conditions reference fields that exist in the webhook payload. Use the Payload Explorer above to see available fields.
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-col items-center py-12 text-center">
      <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-content-tertiary/10 mb-4">
        <AlertTriangle className="h-6 w-6 text-content-tertiary" />
      </div>
      <h3 className="text-sm font-semibold text-content-primary mb-1">No webhooks received in the last 24 hours</h3>
      {lastReceivedAt && (
        <p className="text-xs text-content-tertiary mb-4">
          Last received: {formatDate(lastReceivedAt)}
        </p>
      )}
      <ul className="text-left text-xs text-content-tertiary space-y-1 list-disc list-inside max-w-sm">
        <li>Your service may have stopped sending webhooks</li>
        <li>The webhook URL may have been removed from your service</li>
        <li>Your service may be experiencing an outage</li>
      </ul>
      <div className="mt-4">
        <CopyButton value={webhookUrl} label="Copy webhook URL" />
      </div>
    </div>
  );
}

'use client';

import { useState } from 'react';
import { Copy, Check, ExternalLink } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ApiKeyManager } from '@/components/settings/api-key-manager';
import { McpConnection } from '@/components/settings/mcp-connection';
import { WebhookManager } from '@/components/settings/webhook-manager';
import { ApiSnippets } from '@/components/settings/api-snippets';

export function ApiTab() {
  const [copied, setCopied] = useState(false);
  const webhookUrl = 'https://api.tinyops.cc/api/webhooks';

  const handleCopy = () => {
    navigator.clipboard.writeText(webhookUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="space-y-10">
      <ApiKeyManager />

      <McpConnection />

      <div className="space-y-2 max-w-lg">
        <label className="text-xs font-medium text-content-secondary">Webhook Base URL</label>
        <div className="flex items-center gap-2">
          <code className="flex-1 h-9 flex items-center px-3 rounded-lg bg-surface-secondary border border-edge text-xs font-mono text-content-secondary truncate">
            {webhookUrl}
          </code>
          <Button variant="secondary" size="sm" onClick={handleCopy}>
            {copied ? <Check className="h-3.5 w-3.5 text-success" /> : <Copy className="h-3.5 w-3.5" />}
          </Button>
        </div>
        <p className="text-2xs text-content-tertiary">
          Each rule with a webhook trigger gets a unique URL with a secret token.
        </p>
      </div>

      <WebhookManager />

      <ApiSnippets />

      <div className="pt-2">
        <a
          href="https://docs.tinyops.cc/api/authentication"
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 text-xs text-accent hover:underline"
        >
          Full API documentation <ExternalLink className="h-3 w-3" />
        </a>
      </div>
    </div>
  );
}

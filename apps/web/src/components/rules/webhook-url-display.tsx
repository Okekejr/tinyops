'use client';

import { useState } from 'react';
import { Eye, EyeOff, Webhook, RotateCcw, Shield } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { toast } from 'sonner';
import { CopyButton } from '@/components/ui/copy-button';
import { Button } from '@/components/ui/button';
import { apiClient, getWebhookUrl } from '@/lib/api-client';
import { formatFuture } from '@/lib/format-time';

interface WebhookUrlDisplayProps {
  ruleId: string;
  webhookSecret: string;
  hmacSecret?: string | null;
  previousSecretExpiresAt?: string | null;
  onSecretRotated?: (newSecret: string) => void;
}

export function WebhookUrlDisplay({ ruleId, webhookSecret, hmacSecret: initialHmacSecret, previousSecretExpiresAt: initialExpiresAt, onSecretRotated }: WebhookUrlDisplayProps) {
  const [secretVisible, setSecretVisible] = useState(false);
  const [currentSecret, setCurrentSecret] = useState(webhookSecret);
  const [showRotateConfirm, setShowRotateConfirm] = useState(false);
  const [rotating, setRotating] = useState(false);
  const [hmacSecret, setHmacSecret] = useState(initialHmacSecret ?? null);
  const [hmacVisible, setHmacVisible] = useState(false);
  const [togglingHmac, setTogglingHmac] = useState(false);
  const [previousSecretExpiresAt, setPreviousSecretExpiresAt] = useState(initialExpiresAt ?? null);

  const webhookUrl = getWebhookUrl(ruleId);

  const curlCommand = `curl -X POST ${webhookUrl} \\
  -H "Content-Type: application/json" \\
  -H "X-Webhook-Secret: ${currentSecret}" \\
  -d '{"event": "test", "data": {}}'`;

  const gracePeriodActive = previousSecretExpiresAt && new Date(previousSecretExpiresAt) > new Date();

  const handleRotate = async () => {
    setRotating(true);
    try {
      const result = await apiClient.rotateWebhookSecret(ruleId);
      setCurrentSecret(result.newSecret);
      setPreviousSecretExpiresAt(result.oldSecretExpiresAt);
      onSecretRotated?.(result.newSecret);
      setShowRotateConfirm(false);
      toast.success('Secret rotated. Your previous secret will work for 24 hours.');
    } catch { /* keep current */ }
    setRotating(false);
  };

  const handleToggleHmac = async () => {
    setTogglingHmac(true);
    try {
      const result = await apiClient.setHmac(ruleId, !hmacSecret);
      setHmacSecret(result.hmacSecret);
    } catch { /* keep current */ }
    setTogglingHmac(false);
  };

  return (
    <div className="mb-8 rounded-xl border border-edge bg-surface-secondary/30 p-5 space-y-4">
      <div className="flex items-center gap-2 mb-1">
        <Webhook className="h-4 w-4 text-accent" />
        <h3 className="text-sm font-semibold text-content-primary">Webhook URL</h3>
      </div>

      <div className="space-y-1.5">
        <label className="text-2xs font-medium text-content-tertiary uppercase tracking-wider">Endpoint</label>
        <div className="flex items-center gap-2">
          <code className="flex-1 h-9 flex items-center px-3 rounded-lg bg-surface-secondary border border-edge text-xs font-mono text-content-secondary overflow-x-auto whitespace-nowrap">
            {webhookUrl}
          </code>
          <CopyButton value={webhookUrl} label="Copy webhook URL" />
        </div>
      </div>

      <div className="space-y-1.5">
        <label className="text-2xs font-medium text-content-tertiary uppercase tracking-wider">Secret</label>
        <div className="flex items-center gap-2">
          <code className="flex-1 h-9 flex items-center px-3 rounded-lg bg-surface-secondary border border-edge text-xs font-mono text-content-secondary">
            {secretVisible ? currentSecret : '•'.repeat(32)}
          </code>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setSecretVisible(!secretVisible)}
            aria-label={secretVisible ? 'Hide secret' : 'Show secret'}
          >
            {secretVisible ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
          </Button>
          <CopyButton value={currentSecret} label="Copy webhook secret" />
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setShowRotateConfirm(true)}
            aria-label="Rotate secret"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>

      <AnimatePresence>
        {showRotateConfirm && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            className="overflow-hidden"
          >
            <div className="rounded-lg border border-warning/30 bg-warning/5 px-4 py-3 space-y-3">
              <p className="text-xs text-content-secondary">
                Rotating the secret will invalidate the current secret in 24 hours.
                During the grace period, both old and new secrets will be accepted.
                Update your service&apos;s webhook settings within 24 hours.
              </p>
              <div className="flex items-center gap-2">
                <Button variant="ghost" size="sm" onClick={() => setShowRotateConfirm(false)}>Cancel</Button>
                <Button variant="secondary" size="sm" onClick={handleRotate} disabled={rotating}>
                  {rotating ? 'Rotating...' : 'Rotate Secret'}
                </Button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {gracePeriodActive && (
        <div className="rounded-lg bg-accent/5 border border-accent/20 p-3">
          <div className="flex items-center gap-2 text-sm font-medium text-accent">
            <Shield className="h-4 w-4" />
            Grace period active
          </div>
          <p className="mt-1 text-xs text-content-secondary">
            Your previous secret is still accepted until{' '}
            <span className="font-medium">{formatFuture(new Date(previousSecretExpiresAt))}</span>.
            Update the secret in your webhook consumer, then test with the &quot;Send Test&quot; button above to verify.
          </p>
        </div>
      )}

      <div className="space-y-2 pt-2 border-t border-edge">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Shield className="h-3.5 w-3.5 text-content-tertiary" />
            <span className="text-xs font-medium text-content-secondary">Signature Verification (HMAC-SHA256)</span>
          </div>
          <Button
            variant={hmacSecret ? 'secondary' : 'ghost'}
            size="sm"
            onClick={handleToggleHmac}
            disabled={togglingHmac}
          >
            {togglingHmac ? 'Updating...' : hmacSecret ? 'Disable' : 'Enable'}
          </Button>
        </div>

        {hmacSecret && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="space-y-1.5">
            <p className="text-2xs text-content-tertiary">
              Incoming webhooks must include a valid HMAC-SHA256 signature in the X-Signature-256, X-Hub-Signature-256, or Stripe-Signature header.
            </p>
            <div className="flex items-center gap-2">
              <code className="flex-1 h-9 flex items-center px-3 rounded-lg bg-surface-secondary border border-edge text-xs font-mono text-content-secondary">
                {hmacVisible ? hmacSecret : '•'.repeat(32)}
              </code>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setHmacVisible(!hmacVisible)}
                aria-label={hmacVisible ? 'Hide HMAC secret' : 'Show HMAC secret'}
              >
                {hmacVisible ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              </Button>
              <CopyButton value={hmacSecret} label="Copy HMAC secret" />
            </div>
          </motion.div>
        )}
      </div>

      <div className="space-y-1.5">
        <label className="text-2xs font-medium text-content-tertiary uppercase tracking-wider">cURL Test Command</label>
        <div className="relative">
          <pre className="rounded-lg bg-surface-primary border border-edge px-4 py-3 text-xs font-mono text-content-secondary overflow-x-auto whitespace-pre">
            {curlCommand}
          </pre>
          <div className="absolute top-2 right-2">
            <CopyButton value={curlCommand} label="Copy cURL command" variant="ghost" />
          </div>
        </div>
      </div>
    </div>
  );
}

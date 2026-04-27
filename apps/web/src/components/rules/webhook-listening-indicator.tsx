'use client';

import { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { CheckCircle } from 'lucide-react';
import { apiClient } from '@/lib/api-client';
import { CopyButton } from '@/components/ui/copy-button';
import { getWebhookUrl } from '@/lib/api-client';

interface WebhookListeningIndicatorProps {
  ruleId: string;
  webhookSecret: string;
  onFirstDelivery?: (payload: unknown) => void;
}

export function WebhookListeningIndicator({ ruleId, webhookSecret, onFirstDelivery }: WebhookListeningIndicatorProps) {
  const [received, setReceived] = useState(false);
  const [payload, setPayload] = useState<unknown>(null);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const callbackRef = useRef(onFirstDelivery);
  callbackRef.current = onFirstDelivery;

  const webhookUrl = getWebhookUrl(ruleId);
  const curlCommand = `curl -X POST ${webhookUrl} \\\n  -H "Content-Type: application/json" \\\n  -H "X-Webhook-Secret: ${webhookSecret}" \\\n  -d '{"event": "test", "data": {}}'`;

  useEffect(() => {
    const poll = async () => {
      try {
        const deliveries = await apiClient.getRuleDeliveries(ruleId, 1, 0);
        if (deliveries.length > 0) {
          setReceived(true);
          setPayload(deliveries[0].requestBody);
          callbackRef.current?.(deliveries[0].requestBody);
          if (intervalRef.current) clearInterval(intervalRef.current);
        }
      } catch { /* keep polling */ }
    };

    intervalRef.current = setInterval(poll, 3000);
    poll();

    return () => {
      if (intervalRef.current) clearInterval(intervalRef.current);
    };
  }, [ruleId]);

  return (
    <div className="rounded-xl border border-edge bg-surface-secondary/30 p-5">
      <AnimatePresence mode="wait">
        {!received ? (
          <motion.div
            key="listening"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="space-y-4"
          >
            <div className="flex items-center gap-3">
              <motion.div
                className="h-3 w-3 rounded-full bg-accent"
                animate={{ scale: [1, 1.3, 1], opacity: [1, 0.6, 1] }}
                transition={{ duration: 1.5, repeat: Infinity, ease: 'easeInOut' }}
              />
              <p className="text-sm font-medium text-content-primary">Listening for incoming webhooks...</p>
            </div>

            <p className="text-xs text-content-tertiary">
              Send a POST request to the URL above from your service, or test with cURL:
            </p>

            <div className="relative">
              <pre className="rounded-lg bg-surface-primary border border-edge px-4 py-3 text-xs font-mono text-content-secondary overflow-x-auto whitespace-pre">
                {curlCommand}
              </pre>
              <div className="absolute top-2 right-2">
                <CopyButton value={curlCommand} label="Copy cURL command" variant="ghost" />
              </div>
            </div>
          </motion.div>
        ) : (
          <motion.div
            key="received"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            className="space-y-3"
          >
            <div className="flex items-center gap-3">
              <motion.div
                initial={{ scale: 0.8 }}
                animate={{ scale: 1 }}
                transition={{ type: 'spring', bounce: 0.4 }}
              >
                <CheckCircle className="h-5 w-5 text-success" />
              </motion.div>
              <p className="text-sm font-medium text-content-primary">Webhook received!</p>
            </div>

            {payload != null && (
              <pre className="rounded-lg bg-surface-primary border border-edge px-4 py-3 text-xs font-mono text-content-secondary overflow-x-auto max-h-32">
                {String(JSON.stringify(payload, null, 2))}
              </pre>
            )}

            <p className="text-xs text-content-tertiary">
              Switch to the Activity tab to explore the payload and see template variables.
            </p>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

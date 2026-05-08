'use client';

import { useEffect, useRef, useCallback } from 'react';
import { toast } from 'sonner';
import { apiClient } from '@/lib/api-client';

const POLL_INTERVAL_MS = 30_000;
const THRESHOLD = 0.9;

export function useRateLimitWarning(hasDeliveries: boolean) {
  const lastFiredAtRef = useRef(0);
  const resetsInMsRef = useRef(0);

  const checkAndWarn = useCallback(async () => {
    if (!hasDeliveries) return;

    const dismissed = localStorage.getItem('rate-limit-warning-dismissed');
    if (dismissed === 'true') return;

    try {
      const status = await apiClient.getPolicyWebhookRateLimitStatus();
      resetsInMsRef.current = status.resetsInMs;
      const percentage = status.limit > 0 ? status.current / status.limit : 0;

      if (percentage >= THRESHOLD) {
        const now = Date.now();
        if (now - lastFiredAtRef.current < resetsInMsRef.current) return;
        lastFiredAtRef.current = now;

        toast.warning('Approaching rate limit', {
          description: `You're at ${Math.round(percentage * 100)}% of the 120 webhook/minute limit. If exceeded, GitHub will be asked to slow down and retry.`,
          duration: Infinity,
          action: {
            label: 'Learn more',
            onClick: () => {
              window.location.href = '/help/rate-limiter#policy-webhooks';
            },
          },
          cancel: {
            label: 'Got it',
            onClick: () => {
              localStorage.setItem('rate-limit-warning-dismissed', 'true');
            },
          },
        });
      }
    } catch {
      // Polling failure is non-critical
    }
  }, [hasDeliveries]);

  useEffect(() => {
    if (!hasDeliveries) return;

    checkAndWarn();
    const interval = setInterval(checkAndWarn, POLL_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [hasDeliveries, checkAndWarn]);
}

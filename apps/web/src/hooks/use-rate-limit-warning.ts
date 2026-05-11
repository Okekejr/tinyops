'use client';

import { useEffect, useRef, useCallback } from 'react';
import { toast } from 'sonner';
import { apiClient } from '@/lib/api-client';

const POLL_INTERVAL_MS = 30_000;
const THRESHOLD = 0.9;
const DISMISS_TTL_MS = 24 * 60 * 60 * 1000;

export function useRateLimitWarning(hasDeliveries: boolean) {
  const lastWindowStartRef = useRef(0);

  const checkAndWarn = useCallback(async () => {
    if (!hasDeliveries) return;
    if (typeof document !== 'undefined' && document.hidden) return;

    try {
      const dismissedAt = localStorage.getItem('rate-limit-warning-dismissed-at');
      if (dismissedAt && Date.now() - Number(dismissedAt) < DISMISS_TTL_MS) return;
    } catch { /* localStorage unavailable */ }

    try {
      const status = await apiClient.getPolicyWebhookRateLimitStatus();
      const percentage = status.limit > 0 ? status.current / status.limit : 0;
      const windowStart = Date.now() - (status.resetsInMs > 0 ? (60_000 - status.resetsInMs) : 0);

      if (percentage >= THRESHOLD) {
        if (Math.abs(windowStart - lastWindowStartRef.current) < 10_000) return;
        lastWindowStartRef.current = windowStart;

        toast.warning('Approaching rate limit', {
          description: `You're at ${Math.round(percentage * 100)}% of the 120 webhook/minute limit. If exceeded, GitHub will be asked to slow down and retry.`,
          duration: 15_000,
          closeButton: true,
          action: {
            label: 'Learn more',
            onClick: () => {
              window.location.href = '/help/rate-limiter#policy-webhooks';
            },
          },
          cancel: {
            label: "Don't show again",
            onClick: () => {
              try { localStorage.setItem('rate-limit-warning-dismissed-at', String(Date.now())); } catch { /* ignore */ }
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

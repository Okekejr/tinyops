'use client';

import { useEffect, useRef } from 'react';
import { toast } from 'sonner';
import { useOperationsHealth } from '@/contexts/operations-health-context';
import { usePoll } from '@/hooks/use-poll';
import { apiClient } from '@/lib/api-client';

export function useSystemEventToasts() {
  const { data: opsHealth } = useOperationsHealth();
  const prevOpsStatus = useRef<string | null>(null);
  const debounceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!opsHealth) return;
    const current = opsHealth.status;
    const prev = prevOpsStatus.current;
    prevOpsStatus.current = current;

    if (!prev || prev === current) return;

    const preTransitionState = prev;

    if (debounceTimer.current) clearTimeout(debounceTimer.current);
    debounceTimer.current = setTimeout(() => {
      const settledStatus = prevOpsStatus.current;
      if (settledStatus === 'degraded' || settledStatus === 'critical') {
        toast.warning('Rate limiting temporarily adjusted', {
          id: 'system-state',
          description: 'Your webhooks continue processing. This resolves automatically.',
          duration: 8000,
        });
      } else if (preTransitionState === 'degraded' || preTransitionState === 'critical') {
        if (settledStatus === 'healthy') {
          toast.success('All systems operational', {
            id: 'system-state',
            description: 'Full functionality restored.',
            duration: 5000,
          });
        }
      }
    }, 3000);

    return () => {
      if (debounceTimer.current) clearTimeout(debounceTimer.current);
    };
  }, [opsHealth?.status]);

  const { data: suppressionHealth } = usePoll(
    () => apiClient.getSuppressionHealth(),
    30_000,
  );

  const prevSuppressionStatus = useRef<string | null>(null);
  const suppressionDebounce = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const status = suppressionHealth?.status;
    if (!status) return;
    const prev = prevSuppressionStatus.current;
    prevSuppressionStatus.current = status;

    if (!prev || prev === status) return;

    if (suppressionDebounce.current) clearTimeout(suppressionDebounce.current);
    suppressionDebounce.current = setTimeout(() => {
      const settled = prevSuppressionStatus.current;
      if (!settled) return;

      if (settled === 'degraded') {
        toast.warning('Notification delivery is temporarily impaired', {
          id: 'notification-suppression',
          description: 'Notifications are still being delivered. Some alerts may arrive more than once.',
          duration: Infinity,
          action: { label: 'View status', onClick: () => { window.location.href = '/health'; } },
        });
      } else if (prev === 'degraded' && settled === 'healthy') {
        toast.dismiss('notification-suppression');
        toast.success('Notification delivery restored', {
          id: 'notification-suppression-recovered',
          description: 'All notifications are being delivered normally.',
          duration: 5000,
        });
      }
    }, 3000);

    return () => {
      if (suppressionDebounce.current) clearTimeout(suppressionDebounce.current);
    };
  }, [suppressionHealth?.status]);
}

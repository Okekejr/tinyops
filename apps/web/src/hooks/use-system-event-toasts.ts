'use client';

import { useEffect, useRef } from 'react';
import { toast } from 'sonner';
import { useOperationsHealth } from '@/contexts/operations-health-context';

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
}

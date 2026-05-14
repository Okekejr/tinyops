'use client';

import { useRef, useCallback, useEffect } from 'react';
import type { UpgradeEvent } from '@tinyops/shared';
import { logger } from '@/lib/logger';

const BATCH_INTERVAL_MS = 2000;
const BATCH_ENDPOINT = '/api/billing/analytics/events';

export function useUpgradeAnalytics() {
  const batchRef = useRef<UpgradeEvent[]>([]);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const flush = useCallback(() => {
    if (batchRef.current.length === 0) return;
    const events = [...batchRef.current];
    batchRef.current = [];

    fetch(BATCH_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(events),
      keepalive: true,
    }).catch((err) => logger.error('Analytics batch send failed', { error: err.message }));
  }, []);

  const track = useCallback((event: UpgradeEvent) => {
    batchRef.current.push(event);
    if (!timerRef.current) {
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        flush();
      }, BATCH_INTERVAL_MS);
    }
  }, [flush]);

  useEffect(() => () => flush(), [flush]);

  return { track };
}

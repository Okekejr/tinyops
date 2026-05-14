'use client';

import { useEffect, useRef } from 'react';

interface UsePollingIntervalOptions {
  enabled?: boolean;
  onConnectionRetry?: boolean;
  lastSuccessAt?: Date | null;
}

export function usePollingInterval(
  fn: () => Promise<void>,
  intervalMs: number,
  options: UsePollingIntervalOptions = {},
) {
  const { enabled = true, onConnectionRetry = true, lastSuccessAt } = options;
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const consecutiveErrorsRef = useRef(0);
  const lastSuccessAtRef = useRef(lastSuccessAt);
  lastSuccessAtRef.current = lastSuccessAt;
  const fetchingRef = useRef(false);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;

    const getInterval = () => {
      const errors = consecutiveErrorsRef.current;
      if (errors < 3) return intervalMs;
      return Math.min(intervalMs * Math.pow(2, errors - 2), 60_000);
    };

    const execute = async () => {
      if (fetchingRef.current) return;
      fetchingRef.current = true;
      try {
        await fnRef.current();
        consecutiveErrorsRef.current = 0;
      } catch {
        consecutiveErrorsRef.current += 1;
      } finally {
        fetchingRef.current = false;
      }
    };

    const schedule = () => {
      timer = setTimeout(async () => {
        if (cancelled) return;
        if (document.visibilityState === 'hidden') {
          if (!cancelled) schedule();
          return;
        }
        await execute();
        if (!cancelled) schedule();
      }, getInterval());
    };

    const handleVisibility = () => {
      if (cancelled) return;
      if (document.visibilityState !== 'visible') return;
      const last = lastSuccessAtRef.current;
      if (!last) return;
      const timeSinceSuccess = Date.now() - last.getTime();
      if (timeSinceSuccess > 5 * 60_000) {
        window.dispatchEvent(new Event('poll-stale-return'));
      }
      if (timeSinceSuccess > intervalMs * 2) {
        void execute();
      }
    };

    document.addEventListener('visibilitychange', handleVisibility);
    void execute().then(() => { if (!cancelled) schedule(); }).catch(() => { if (!cancelled) schedule(); });
    return () => {
      cancelled = true;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [enabled, intervalMs]);

  useEffect(() => {
    if (!enabled || !onConnectionRetry) return;
    let active = true;
    let staggerTimer: ReturnType<typeof setTimeout>;

    const handler = () => {
      const stagger = Math.random() * 2000;
      staggerTimer = setTimeout(() => {
        if (active) fnRef.current().catch(() => undefined);
      }, stagger);
    };

    window.addEventListener('connection-retry', handler);
    return () => {
      active = false;
      clearTimeout(staggerTimer);
      window.removeEventListener('connection-retry', handler);
    };
  }, [enabled, onConnectionRetry]);
}

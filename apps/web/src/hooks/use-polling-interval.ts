'use client';

import { useEffect, useRef } from 'react';

interface UsePollingIntervalOptions {
  enabled?: boolean;
  onConnectionRetry?: boolean;
}

export function usePollingInterval(
  fn: () => Promise<void>,
  intervalMs: number,
  options: UsePollingIntervalOptions = {},
) {
  const { enabled = true, onConnectionRetry = true } = options;
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const consecutiveErrorsRef = useRef(0);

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
      try {
        await fnRef.current();
        consecutiveErrorsRef.current = 0;
      } catch {
        consecutiveErrorsRef.current += 1;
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

    void execute().then(() => { if (!cancelled) schedule(); });
    return () => { cancelled = true; clearTimeout(timer); };
  }, [enabled, intervalMs]);

  useEffect(() => {
    if (!enabled || !onConnectionRetry) return;
    let active = true;
    let staggerTimer: ReturnType<typeof setTimeout>;

    const handler = () => {
      const stagger = Math.random() * 2000;
      staggerTimer = setTimeout(() => {
        if (active) void fnRef.current();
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

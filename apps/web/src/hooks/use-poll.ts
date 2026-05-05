'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

export function usePoll<T>(
  fn: () => Promise<T>,
  intervalMs: number,
  enabled = true,
) {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [isStale, setIsStale] = useState(false);
  const [isWarning, setIsWarning] = useState(false);
  const [lastSuccessAt, setLastSuccessAt] = useState<Date | null>(null);
  const consecutiveErrorsRef = useRef(0);
  const fnRef = useRef(fn);
  fnRef.current = fn;

  const execute = useCallback(async () => {
    try {
      const result = await fnRef.current();
      setData(result);
      setError(null);
      setIsStale(false);
      setIsWarning(false);
      setLastSuccessAt(new Date());
      consecutiveErrorsRef.current = 0;
    } catch (e) {
      setError(e);
      consecutiveErrorsRef.current += 1;
      if (consecutiveErrorsRef.current >= 3) {
        setIsStale(true);
        setIsWarning(false);
      } else if (consecutiveErrorsRef.current >= 1) {
        setIsWarning(true);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;

    const getInterval = () => {
      const errors = consecutiveErrorsRef.current;
      if (errors < 3) return intervalMs;
      return Math.min(intervalMs * Math.pow(2, errors - 2), 60_000);
    };

    const schedule = () => {
      timer = setTimeout(async () => {
        if (cancelled) return;
        await execute();
        if (!cancelled) schedule();
      }, getInterval());
    };

    const init = async () => {
      await execute();
      if (!cancelled) schedule();
    };
    void init();

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [enabled, execute, intervalMs]);

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    let staggerTimer: ReturnType<typeof setTimeout>;

    const handler = () => {
      const stagger = Math.random() * 2000;
      staggerTimer = setTimeout(() => {
        if (active) void execute();
      }, stagger);
    };

    window.addEventListener('connection-retry', handler);
    return () => {
      active = false;
      clearTimeout(staggerTimer);
      window.removeEventListener('connection-retry', handler);
    };
  }, [enabled, execute]);

  return {
    data,
    loading,
    error,
    refresh: execute,
    setData,
    isStale,
    isWarning,
    lastSuccessAt,
  };
}

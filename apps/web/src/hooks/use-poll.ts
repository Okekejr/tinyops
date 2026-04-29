'use client';

import { useEffect, useRef, useState, useCallback } from 'react';

export function usePoll<T>(
  fn: () => Promise<T>,
  intervalMs: number,
  enabled = true,
) {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [consecutiveErrors, setConsecutiveErrors] = useState(0);
  const [lastSuccessAt, setLastSuccessAt] = useState<Date | null>(null);
  const fnRef = useRef(fn);
  fnRef.current = fn;

  const refresh = useCallback(async () => {
    try {
      const result = await fnRef.current();
      setData(result);
      setError(null);
      setConsecutiveErrors(0);
      setLastSuccessAt(new Date());
    } catch (e) {
      setError(e);
      setConsecutiveErrors((c) => c + 1);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!enabled) return;
    refresh();
    const id = setInterval(refresh, intervalMs);
    return () => clearInterval(id);
  }, [intervalMs, enabled, refresh]);

  return {
    data,
    loading,
    refresh,
    setData,
    error,
    isStale: consecutiveErrors >= 3,
    lastSuccessAt,
  };
}

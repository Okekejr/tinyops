'use client';

import { useCallback, useRef, useState } from 'react';
import { usePollingInterval } from '@/hooks/use-polling-interval';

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
      throw e;
    } finally {
      setLoading(false);
    }
  }, []);

  usePollingInterval(execute, intervalMs, { enabled });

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

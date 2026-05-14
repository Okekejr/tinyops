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
  const [isFetching, setIsFetching] = useState(false);
  const [lastSuccessAt, setLastSuccessAt] = useState<Date | null>(null);
  const consecutiveErrorsRef = useRef(0);
  const fnRef = useRef(fn);
  fnRef.current = fn;

  // usePoll does NOT call recordSuccess/recordFailure on ConnectionStatusProvider.
  // ConnectionWiring already reports all API calls. Direct reporting here would
  // double-count failures, causing thresholds to fire at 50% of intended count.

  const execute = useCallback(async () => {
    setIsFetching(true);
    window.dispatchEvent(new Event('poll-fetch-start'));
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
      setIsFetching(false);
      window.dispatchEvent(new Event('poll-fetch-end'));
    }
  }, []);

  usePollingInterval(execute, intervalMs, { enabled, lastSuccessAt });

  return {
    data,
    loading,
    error,
    refresh: execute,
    setData,
    isStale,
    isWarning,
    isFetching,
    lastSuccessAt,
  };
}

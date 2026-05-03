'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { showErrorToast } from '@/lib/error-toast';

type ErrorMode = 'toast' | 'inline';

interface UseApiCallOptions<T> {
  onError?: ErrorMode;
  retryable?: boolean;
  fallback?: T;
  enabled?: boolean;
}

interface UseApiCallResult<T> {
  data: T | null;
  loading: boolean;
  error: unknown;
  retry: () => Promise<void>;
  setData: React.Dispatch<React.SetStateAction<T | null>>;
}

export function useApiCall<T>(
  fn: () => Promise<T>,
  options: UseApiCallOptions<T> = {},
): UseApiCallResult<T> {
  const { onError = 'toast', retryable = true, fallback, enabled = true } = options;
  const [data, setData] = useState<T | null>(fallback ?? null);
  const [loading, setLoading] = useState(enabled);
  const [error, setError] = useState<unknown>(null);
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  const retryableRef = useRef(retryable);
  retryableRef.current = retryable;
  const executeRef = useRef<() => Promise<void>>();

  const execute = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const result = await fnRef.current();
      setData(result);
    } catch (e) {
      setError(e);
      if (onErrorRef.current === 'toast') {
        showErrorToast(e, retryableRef.current
          ? { onRetry: () => void executeRef.current?.() }
          : undefined);
      }
    } finally {
      setLoading(false);
    }
  }, []);
  executeRef.current = execute;

  useEffect(() => {
    if (enabled) void execute();
  }, [enabled, execute]);

  return { data, loading, error, retry: execute, setData };
}

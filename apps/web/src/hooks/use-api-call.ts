'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { showErrorToast } from '@/lib/error-toast';
import { getErrorAction } from '@/lib/error-actions';
import { ApiError } from '@/lib/api-client';
import { useConnectionStatus } from '@/components/providers/connection-status-provider';
import { toast } from 'sonner';

type ErrorMode = 'toast' | 'inline';

interface UseApiCallOptions<T> {
  onError?: ErrorMode;
  retryable?: boolean;
  idempotent?: boolean;
  fallback?: T;
  enabled?: boolean;
}

interface UseApiCallResult<T> {
  data: T | null;
  loading: boolean;
  error: unknown;
  retrying: boolean;
  retryCount: number;
  retry: () => Promise<void>;
  setData: React.Dispatch<React.SetStateAction<T | null>>;
}

const MAX_AUTO_RETRIES = 3;
const AUTO_RETRY_TOAST_ID = 'auto-retry-global';

export function useApiCall<T>(
  fn: () => Promise<T>,
  options: UseApiCallOptions<T> = {},
): UseApiCallResult<T> {
  const { onError = 'toast', retryable = true, idempotent = false, fallback, enabled = true } = options;
  const [data, setData] = useState<T | null>(fallback ?? null);
  const [loading, setLoading] = useState(enabled);
  const [error, setError] = useState<unknown>(null);
  const [retrying, setRetrying] = useState(false);
  const [retryCount, setRetryCount] = useState(0);

  const fnRef = useRef(fn);
  fnRef.current = fn;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  const retryableRef = useRef(retryable);
  retryableRef.current = retryable;
  const idempotentRef = useRef(idempotent);
  idempotentRef.current = idempotent;
  const connectionStatusRef = useRef<'connected' | 'degraded' | 'disconnected'>('connected');
  const executeRef = useRef<() => Promise<void>>();
  const mountedRef = useRef(true);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout>>();
  const staggerTimerRef = useRef<ReturnType<typeof setTimeout>>();
  const abortRef = useRef<AbortController | null>(null);
  const retryCountRef = useRef(0);
  const isRetryingRef = useRef(false);

  const { status: connectionStatus } = useConnectionStatus();
  connectionStatusRef.current = connectionStatus;

  const execute = useCallback(async () => {
    if (!mountedRef.current) return;

    abortRef.current?.abort();
    abortRef.current = new AbortController();

    if (!isRetryingRef.current) {
      retryCountRef.current = 0;
      setRetryCount(0);
    }

    setLoading(true);
    setError(null);

    try {
      const result = await fnRef.current();
      if (!mountedRef.current) return;
      setData(result);

      if (isRetryingRef.current) {
        toast.success('Done. Connection recovered.', {
          id: AUTO_RETRY_TOAST_ID,
          duration: 2000,
        });
        isRetryingRef.current = false;
        retryCountRef.current = 0;
        setRetryCount(0);
        setRetrying(false);
      }
    } catch (e) {
      if (!mountedRef.current) return;
      if (e instanceof DOMException && e.name === 'AbortError') return;

      const action = e instanceof ApiError ? getErrorAction(e) : 'retry';
      const canAutoRetry = action === 'auto_retry'
        && idempotentRef.current
        && retryCountRef.current < MAX_AUTO_RETRIES;

      if (canAutoRetry) {
        retryCountRef.current++;
        isRetryingRef.current = true;
        setRetryCount(retryCountRef.current);
        setRetrying(true);

        if (connectionStatusRef.current === 'connected') {
          toast.loading(`Reconnecting... (attempt ${retryCountRef.current}/${MAX_AUTO_RETRIES})`, {
            id: AUTO_RETRY_TOAST_ID,
            description: 'Retrying automatically.',
            action: {
              label: 'Cancel',
              onClick: () => {
                clearTimeout(retryTimerRef.current);
                abortRef.current?.abort();
                isRetryingRef.current = false;
                retryCountRef.current = 0;
                setRetryCount(0);
                setRetrying(false);
                toast.dismiss(AUTO_RETRY_TOAST_ID);
              },
            },
          });
        }

        const delay = Math.min(1000 * Math.pow(2, retryCountRef.current - 1), 5000);
        retryTimerRef.current = setTimeout(() => {
          if (mountedRef.current) void executeRef.current?.();
        }, delay);
        return;
      }

      setError(e);
      setRetrying(false);
      isRetryingRef.current = false;

      if (retryCountRef.current > 0) {
        toast.error('Could not complete request', {
          id: AUTO_RETRY_TOAST_ID,
          description: 'The service is temporarily unavailable.',
          action: retryableRef.current
            ? { label: 'Retry now', onClick: () => void executeRef.current?.() }
            : undefined,
          duration: 30_000,
        });
        retryCountRef.current = 0;
        setRetryCount(0);
      } else if (onErrorRef.current === 'toast') {
        showErrorToast(e, retryableRef.current
          ? { onRetry: () => void executeRef.current?.() }
          : undefined);
      }
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  }, []);
  executeRef.current = execute;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearTimeout(retryTimerRef.current);
      clearTimeout(staggerTimerRef.current);
      abortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (enabled) {
      void execute();
    } else {
      clearTimeout(retryTimerRef.current);
      abortRef.current?.abort();
      isRetryingRef.current = false;
      retryCountRef.current = 0;
      setRetrying(false);
      setRetryCount(0);
    }
  }, [enabled, execute]);

  useEffect(() => {
    const handler = () => {
      if (error === null && !isRetryingRef.current) return;
      const stagger = Math.random() * 2000;
      retryCountRef.current = 0;
      isRetryingRef.current = false;
      setRetryCount(0);
      setRetrying(false);
      clearTimeout(staggerTimerRef.current);
      staggerTimerRef.current = setTimeout(() => {
        if (mountedRef.current) void executeRef.current?.();
      }, stagger);
    };
    window.addEventListener('connection-retry', handler);
    return () => {
      window.removeEventListener('connection-retry', handler);
      clearTimeout(staggerTimerRef.current);
    };
  }, [error]);

  return { data, loading, error, retrying, retryCount, retry: execute, setData };
}

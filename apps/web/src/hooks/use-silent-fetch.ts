'use client';

import { useState, useEffect, useRef } from 'react';

interface UseSilentFetchOptions {
  retryDelay?: number;
  maxRetries?: number;
}

type SilentFetchStatus = 'loading' | 'success' | 'failed';

interface UseSilentFetchResult<T> {
  data: T | null;
  status: SilentFetchStatus;
}

export function useSilentFetch<T>(
  fetcher: () => Promise<T | null>,
  options: UseSilentFetchOptions = {},
): UseSilentFetchResult<T> {
  const { retryDelay = 3000, maxRetries = 1 } = options;
  const [data, setData] = useState<T | null>(null);
  const [status, setStatus] = useState<SilentFetchStatus>('loading');
  const retriesRef = useRef(0);
  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;

  useEffect(() => {
    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout>;
    retriesRef.current = 0;

    const attempt = async () => {
      try {
        const result = await fetcherRef.current();
        if (!cancelled) {
          setData(result);
          setStatus('success');
        }
      } catch {
        if (!cancelled && retriesRef.current < maxRetries) {
          retriesRef.current++;
          retryTimer = setTimeout(() => { if (!cancelled) attempt(); }, retryDelay);
        } else if (!cancelled) {
          setStatus('failed');
        }
      }
    };

    attempt();
    return () => { cancelled = true; clearTimeout(retryTimer); };
  }, [retryDelay, maxRetries]);

  return { data, status };
}

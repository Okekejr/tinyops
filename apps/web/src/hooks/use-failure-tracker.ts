'use client';

import { useRef, useCallback, useState } from 'react';

interface UseFailureTrackerOptions {
  threshold?: number;
  onPersistentFailure?: (error: unknown) => void;
}

export function useFailureTracker(
  fetchFn: () => Promise<void>,
  opts: UseFailureTrackerOptions = {},
) {
  const { threshold = 3, onPersistentFailure } = opts;
  const failCountRef = useRef(0);
  const [isPersistentFailure, setIsPersistentFailure] = useState(false);

  const execute = useCallback(async () => {
    try {
      await fetchFn();
      failCountRef.current = 0;
      setIsPersistentFailure(false);
    } catch (error) {
      failCountRef.current++;
      if (failCountRef.current >= threshold) {
        setIsPersistentFailure(true);
        onPersistentFailure?.(error);
      }
    }
  }, [fetchFn, threshold, onPersistentFailure]);

  const reset = useCallback(() => {
    failCountRef.current = 0;
    setIsPersistentFailure(false);
  }, []);

  return { execute, isPersistentFailure, consecutiveFailures: failCountRef, reset };
}

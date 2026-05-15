'use client';

import { createContext, useContext, useState, useCallback, useRef, useEffect, type ReactNode } from 'react';

interface ConnectionState {
  status: 'connected' | 'degraded' | 'disconnected';
  consecutiveFailures: number;
  lastSuccessAt: number;
  manualRetries: number;
}

interface ConnectionContextValue extends ConnectionState {
  recordSuccess: () => void;
  recordFailure: () => void;
  retry: () => void;
}

const ConnectionContext = createContext<ConnectionContextValue>({
  status: 'connected',
  consecutiveFailures: 0,
  lastSuccessAt: Date.now(),
  manualRetries: 0,
  recordSuccess: () => {},
  recordFailure: () => {},
  retry: () => {},
});

export function useConnectionStatus() {
  return useContext(ConnectionContext);
}

let _currentStatus: 'connected' | 'degraded' | 'disconnected' = 'connected';

export function getConnectionStatus() {
  return _currentStatus;
}

const DEGRADED_THRESHOLD = 3;
const DISCONNECTED_THRESHOLD = 5;
const SHOW_DEBOUNCE_MS = 10_000;
const HIDE_DEBOUNCE_MS = 5_000;

export function ConnectionStatusProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<ConnectionState>({
    status: 'connected',
    consecutiveFailures: 0,
    lastSuccessAt: Date.now(),
    manualRetries: 0,
  });

  const failureSinceRef = useRef<number | null>(null);
  const successSinceRef = useRef<number | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout>>();

  const evaluateStatus = useCallback(() => {
    setState((prev) => {
      const { consecutiveFailures } = prev;
      const now = Date.now();
      let next = prev;

      if (consecutiveFailures >= DISCONNECTED_THRESHOLD && failureSinceRef.current && now - failureSinceRef.current >= SHOW_DEBOUNCE_MS) {
        next = { ...prev, status: 'disconnected' };
      } else if (consecutiveFailures >= DEGRADED_THRESHOLD && failureSinceRef.current && now - failureSinceRef.current >= SHOW_DEBOUNCE_MS) {
        next = { ...prev, status: 'degraded' };
      } else if (consecutiveFailures === 0 && successSinceRef.current && now - successSinceRef.current >= HIDE_DEBOUNCE_MS) {
        next = { ...prev, status: 'connected', manualRetries: 0 };
      }

      _currentStatus = next.status;
      return next;
    });
  }, []);

  const recordFailure = useCallback(() => {
    successSinceRef.current = null;
    setState((prev) => {
      const failures = prev.consecutiveFailures + 1;
      if (failures === 1) failureSinceRef.current = Date.now();
      return { ...prev, consecutiveFailures: failures };
    });
    clearTimeout(timerRef.current);
    timerRef.current = setTimeout(evaluateStatus, SHOW_DEBOUNCE_MS);
  }, [evaluateStatus]);

  const recordSuccess = useCallback(() => {
    failureSinceRef.current = null;
    setState((prev) => {
      if (prev.consecutiveFailures === 0 && prev.status === 'connected') return prev;
      if (!successSinceRef.current) successSinceRef.current = Date.now();
      return { ...prev, consecutiveFailures: 0, lastSuccessAt: Date.now() };
    });
    clearTimeout(timerRef.current);
    timerRef.current = setTimeout(evaluateStatus, HIDE_DEBOUNCE_MS);
  }, [evaluateStatus]);

  const retry = useCallback(() => {
    setState((prev) => ({ ...prev, manualRetries: prev.manualRetries + 1 }));
    window.dispatchEvent(new CustomEvent('connection-retry'));
  }, []);

  useEffect(() => () => clearTimeout(timerRef.current), []);

  return (
    <ConnectionContext.Provider value={{ ...state, recordSuccess, recordFailure, retry }}>
      {children}
    </ConnectionContext.Provider>
  );
}

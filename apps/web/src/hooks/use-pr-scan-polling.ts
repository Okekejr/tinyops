'use client';

import { useState, useRef, useCallback, useEffect } from 'react';
import { apiClient } from '@/lib/api-client';
import type { PrScanPhase, PrScanProgress, ScanResult, PrScanStatusResponse } from '@tinyops/shared';

interface UsePrScanPollingOptions {
  onComplete?: (result: ScanResult) => void;
  onError?: (error: string) => void;
  hardTimeoutMs?: number;
}

interface UsePrScanPollingReturn {
  start: (repo: string) => void;
  cancel: () => void;
  phase: PrScanPhase | null;
  progress: PrScanProgress | null;
  result: ScanResult | null;
  error: string | null;
  partial: boolean;
  partialReason: string | null;
  stalled: boolean;
  running: boolean;
}

function getPollInterval(elapsedMs: number): number {
  if (elapsedMs < 5000) return 1000;
  if (elapsedMs < 20000) return 2000;
  return 3000;
}

export function usePrScanPolling(options: UsePrScanPollingOptions = {}): UsePrScanPollingReturn {
  const [phase, _setPhase] = useState<PrScanPhase | null>(null);
  const [progress, setProgress] = useState<PrScanProgress | null>(null);
  const [result, setResult] = useState<ScanResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [partial, setPartial] = useState(false);
  const [partialReason, setPartialReason] = useState<string | null>(null);
  const [stalled, setStalled] = useState(false);
  const [running, setRunning] = useState(false);

  const onCompleteRef = useRef(options.onComplete);
  onCompleteRef.current = options.onComplete;
  const onErrorRef = useRef(options.onError);
  onErrorRef.current = options.onError;

  const cancelledRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout>>();
  const startTimeRef = useRef(0);
  const lastProgressRef = useRef({ scanned: 0, at: Date.now() });
  const pollFailCountRef = useRef(0);
  const phaseRef = useRef<PrScanPhase | null>(null);
  const setPhase = useCallback((p: PrScanPhase | null) => { phaseRef.current = p; _setPhase(p); }, []);

  const cleanup = useCallback(() => {
    cancelledRef.current = true;
    clearTimeout(timerRef.current);
  }, []);

  useEffect(() => cleanup, [cleanup]);

  // Visibility change: reset stall timer and re-poll
  useEffect(() => {
    if (!running) return;
    const handler = () => {
      if (document.visibilityState === 'visible') {
        lastProgressRef.current.at = Date.now();
        setStalled(false);
        apiClient.getPrScanStatus().then((s) => {
          if (s && 'scanId' in s) {
            const status = s as PrScanStatusResponse;
            setPhase(status.phase);
            if (status.progress) setProgress(status.progress);
          }
        }).catch((e) => { console.error(e); });
      }
    };
    document.addEventListener('visibilitychange', handler);
    return () => document.removeEventListener('visibilitychange', handler);
  }, [running]);

  const startPolling = useCallback(() => {
    const poll = async () => {
      if (cancelledRef.current) return;

      try {
        const status = await apiClient.getPrScanStatus() as PrScanStatusResponse | Record<string, never>;
        if (cancelledRef.current) return;

        if (!('scanId' in status)) {
          timerRef.current = setTimeout(poll, 2000);
          return;
        }

        const s = status as PrScanStatusResponse;
        setPhase(s.phase);
        if (s.progress) {
          setProgress(s.progress);
          if (s.progress.scanned !== lastProgressRef.current.scanned) {
            lastProgressRef.current = { scanned: s.progress.scanned, at: Date.now() };
            setStalled(false);
          } else if (Date.now() - lastProgressRef.current.at > 15_000) {
            setStalled(true);
          }
        }

        pollFailCountRef.current = 0;

        if (s.status === 'completed' && s.result) {
          setResult(s.result);
          setRunning(false);
          if (s.partial) {
            setPartial(true);
            setPartialReason(s.partialReason ?? null);
          }
          onCompleteRef.current?.(s.result);
          return;
        }

        if (s.status === 'failed') {
          const msg = s.error ?? 'Scan failed';
          setError(msg);
          setRunning(false);
          onErrorRef.current?.(msg);
          return;
        }
      } catch {
        pollFailCountRef.current++;
        if (pollFailCountRef.current >= 3) {
          setError('Connection lost. The scan may still be processing.');
          setRunning(false);
          onErrorRef.current?.('Connection lost');
          return;
        }
      }

      // Hard timeout
      const elapsed = Date.now() - startTimeRef.current;
      const isAnalyzing = phaseRef.current === 'analyzing';
      const timeout = options.hardTimeoutMs ?? (isAnalyzing ? 90_000 : 45_000);
      if (elapsed > timeout) {
        setError('Scan is taking longer than expected. Results will appear on your dashboard when ready.');
        setRunning(false);
        return;
      }

      if (!cancelledRef.current) {
        timerRef.current = setTimeout(poll, getPollInterval(Date.now() - startTimeRef.current));
      }
    };

    timerRef.current = setTimeout(poll, 1000);
  }, [options.hardTimeoutMs]);

  const start = useCallback((repo: string) => {
    cancelledRef.current = false;
    pollFailCountRef.current = 0;
    startTimeRef.current = Date.now();
    lastProgressRef.current = { scanned: 0, at: Date.now() };
    setPhase('connecting');
    setProgress(null);
    setResult(null);
    setError(null);
    setPartial(false);
    setPartialReason(null);
    setStalled(false);
    setRunning(true);

    apiClient.startPrScan(repo).then(() => {
      startPolling();
    }).catch((err) => {
      const msg = err instanceof Error ? err.message : 'Failed to start scan';
      setError(msg);
      setRunning(false);
      onErrorRef.current?.(msg);
    });
  }, [startPolling]);

  const cancel = useCallback(() => {
    cleanup();
    setRunning(false);
  }, [cleanup]);

  return { start, cancel, phase, progress, result, error, partial, partialReason, stalled, running };
}

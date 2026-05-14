'use client';

import { useState, useRef, useCallback, useEffect } from 'react';
import { apiClient } from '@/lib/api-client';
import { showErrorToast } from '@/lib/error-toast';
import { logger } from '@/lib/logger';
import { saveScanSnapshot, getScanSnapshot, clearScanSnapshot, type ScanSnapshot } from '@/lib/scan-snapshot';
import type { PrScanPhase, PrScanProgress, ScanResult, PrScanStatusResponse } from '@tinyops/shared';

interface UsePrScanPollingOptions {
  onComplete?: (result: ScanResult) => void;
  onError?: (error: string) => void;
  hardTimeoutMs?: number;
  orgId?: string;
}

export type StallLevel = 'none' | 'slow' | 'stalled' | 'stuck';

interface UsePrScanPollingReturn {
  start: (repo: string) => void;
  cancel: () => void;
  reset: () => void;
  resetStallTimer: () => void;
  checkOnce: () => Promise<void>;
  dismissInterrupted: () => void;
  reconnect: () => void;
  phase: PrScanPhase | null;
  progress: PrScanProgress | null;
  result: ScanResult | null;
  error: string | null;
  partial: boolean;
  partialReason: string | null;
  stalled: boolean;
  stallLevel: StallLevel;
  running: boolean;
  interrupted: boolean;
  lastSnapshot: ScanSnapshot | null;
  cancelling: boolean;
  startedAt: string | null;
  ttlExpiresAt: string | null;
  wasAbandoned: boolean;
  abandonReason: string | null;
  actorId: string | null;
}

const START_DEBOUNCE_MS = 2000;
const STALL_TIER_SLOW_MS = 10_000;
const STALL_TIER_STALLED_MS = 20_000;
const STALL_TIER_STUCK_MS = 45_000;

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
  const [stallLevel, setStallLevel] = useState<StallLevel>('none');
  const stalled = stallLevel !== 'none';
  const [running, setRunning] = useState(false);
  const [interrupted, setInterrupted] = useState(false);
  const [lastSnapshot, setLastSnapshot] = useState<ScanSnapshot | null>(null);
  const [startedAt, setStartedAt] = useState<string | null>(null);
  const [ttlExpiresAt, setTtlExpiresAt] = useState<string | null>(null);
  const [wasAbandoned, setWasAbandoned] = useState(false);
  const [abandonReason, setAbandonReason] = useState<string | null>(null);
  const [actorId, setActorId] = useState<string | null>(null);

  const onCompleteRef = useRef(options.onComplete);
  onCompleteRef.current = options.onComplete;
  const onErrorRef = useRef(options.onError);
  onErrorRef.current = options.onError;
  const orgIdRef = useRef(options.orgId);
  orgIdRef.current = options.orgId;

  const cancelledRef = useRef(false);
  const ttlExpiresAtRef = useRef<string | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout>>();
  const startTimeRef = useRef(0);
  const lastProgressRef = useRef({ scanned: 0, at: Date.now() });
  const pollFailCountRef = useRef(0);
  const notFoundCountRef = useRef(0);
  const phaseRef = useRef<PrScanPhase | null>(null);
  const runningRef = useRef(false);
  const startingRef = useRef(false);
  const lastStartRef = useRef(0);
  const setPhase = useCallback((p: PrScanPhase | null) => { phaseRef.current = p; _setPhase(p); }, []);

  useEffect(() => { runningRef.current = running; }, [running]);

  const cleanup = useCallback(() => {
    cancelledRef.current = true;
    clearTimeout(timerRef.current);
  }, []);

  useEffect(() => cleanup, [cleanup]);

  useEffect(() => {
    if (!running) return;
    const handler = () => {
      if (document.visibilityState === 'visible' && runningRef.current) {
        const ttl = ttlExpiresAtRef.current;
        if (ttl && new Date(ttl).getTime() < Date.now()) {
          setError('Scan expired while this tab was inactive. Start a new scan.');
          setRunning(false);
          return;
        }
        const elapsed = Date.now() - startTimeRef.current;
        const isAnalyzing = phaseRef.current === 'analyzing';
        const timeout = options.hardTimeoutMs ?? (isAnalyzing ? 90_000 : 45_000);
        if (elapsed > timeout) {
          setError('Scan timed out while this tab was inactive. Check if results are ready or start a new scan.');
          setRunning(false);
          return;
        }
        lastProgressRef.current = { ...lastProgressRef.current, at: Date.now() };
        setStallLevel('none');
        apiClient.getPrScanStatus().then((s) => {
          if (cancelledRef.current) return;
          if (s.status !== 'not_found') {
            setPhase(s.phase);
            if (s.progress) setProgress(s.progress);
          }
        }).catch((e) => { logger.warn('Background scan status check failed', { err: e }); });
      }
    };
    document.addEventListener('visibilitychange', handler);
    return () => document.removeEventListener('visibilitychange', handler);
  }, [running, options.hardTimeoutMs]);

  const startPolling = useCallback(() => {
    const poll = async () => {
      if (cancelledRef.current) return;

      try {
        const s = await apiClient.getPrScanStatus();
        if (cancelledRef.current) return;

        if (s.status === 'not_found') {
          const snapshot = getScanSnapshot('prScan', orgIdRef.current ?? '');
          if (snapshot) {
            setInterrupted(true);
            setLastSnapshot(snapshot);
            setRunning(false);
            return;
          }
          notFoundCountRef.current++;
          if (notFoundCountRef.current >= 3) {
            setRunning(false);
            setError('No active scan. Start a new scan to check your repositories.');
            return;
          }
          timerRef.current = setTimeout(poll, 2000);
          return;
        }
        notFoundCountRef.current = 0;

        if (s.startedAt) setStartedAt(s.startedAt);
        if (s.ttlExpiresAt) { setTtlExpiresAt(s.ttlExpiresAt); ttlExpiresAtRef.current = s.ttlExpiresAt; }
        if ((s as { actorId?: string }).actorId) setActorId((s as { actorId?: string }).actorId!);

        if (s.status === 'abandoned') {
          clearScanSnapshot('prScan', orgIdRef.current ?? '');
          setWasAbandoned(true);
          setAbandonReason(s.abandonReason ?? null);
          setError(s.error ?? 'Operation was automatically stopped.');
          setRunning(false);
          setCancelling(false);
          return;
        }

        setPhase(s.phase);
        if (s.progress) {
          setProgress(s.progress);
          saveScanSnapshot('prScan', orgIdRef.current ?? '', {
            phase: s.phase,
            scanned: s.progress.scanned,
            total: s.progress.total,
            timestamp: Date.now(),
          });
          if (s.progress.scanned !== lastProgressRef.current.scanned) {
            lastProgressRef.current = { scanned: s.progress.scanned, at: Date.now() };
            setStallLevel('none');
          } else {
            const stallDuration = Date.now() - lastProgressRef.current.at;
            if (stallDuration > STALL_TIER_STUCK_MS) setStallLevel('stuck');
            else if (stallDuration > STALL_TIER_STALLED_MS) setStallLevel('stalled');
            else if (stallDuration > STALL_TIER_SLOW_MS) setStallLevel('slow');
            else setStallLevel('none');
          }
          if (s.progress.progressStale) {
            setStallLevel((prev) => prev === 'none' ? 'slow' : prev);
          }
        }

        pollFailCountRef.current = 0;

        if (s.status === 'completed' && s.result) {
          clearScanSnapshot('prScan', orgIdRef.current ?? '');
          setResult(s.result);
          setRunning(false);
          setCancelling(false);
          if (s.partial) {
            setPartial(true);
            setPartialReason(s.partialReason ?? null);
          }
          onCompleteRef.current?.(s.result);
          return;
        }

        if (s.status === 'failed') {
          clearScanSnapshot('prScan', orgIdRef.current ?? '');
          const msg = s.error ?? 'Scan failed';
          setError(msg);
          setRunning(false);
          setCancelling(false);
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
    if (startingRef.current || runningRef.current) return;
    const now = Date.now();
    if (now - lastStartRef.current < START_DEBOUNCE_MS) return;

    startingRef.current = true;
    lastStartRef.current = now;
    cancelledRef.current = false;
    pollFailCountRef.current = 0;
    notFoundCountRef.current = 0;
    startTimeRef.current = Date.now();
    lastProgressRef.current = { scanned: 0, at: Date.now() };
    setPhase('connecting');
    setProgress(null);
    setResult(null);
    setError(null);
    setPartial(false);
    setPartialReason(null);
    setStallLevel('none');
    setRunning(true);
    setInterrupted(false);
    setLastSnapshot(null);

    apiClient.startPrScan(repo).then(() => {
      startPolling();
    }).catch((err) => {
      const msg = err instanceof Error ? err.message : 'Failed to start scan';
      setError(msg);
      setRunning(false);
      onErrorRef.current?.(msg);
    }).finally(() => {
      startingRef.current = false;
    });
  }, [startPolling]);

  const [cancelling, setCancelling] = useState(false);

  const cancel = useCallback(() => {
    apiClient.forceCancelScan().then(({ cancelled }) => {
      if (!cancelled) {
        cleanup();
        setRunning(false);
        return;
      }
      setCancelling(true);
    }).catch((err) => {
      showErrorToast(err, { onRetry: () => cancel() });
      cleanup();
      setRunning(false);
    });
  }, [cleanup]);

  const reset = useCallback(() => {
    cleanup();
    setRunning(false);
    setStallLevel('none');
    setStartedAt(null);
    setTtlExpiresAt(null);
    setWasAbandoned(false);
    setAbandonReason(null);
    setActorId(null);
    setPhase(null);
    setProgress(null);
    setResult(null);
    setError(null);
    setPartial(false);
    setPartialReason(null);
    setInterrupted(false);
    setLastSnapshot(null);
    setCancelling(false);
    lastProgressRef.current = { scanned: 0, at: Date.now() };
  }, [cleanup]);

  const resetStallTimer = useCallback(() => {
    setStallLevel('none');
    lastProgressRef.current = { scanned: 0, at: Date.now() };
  }, []);

  const checkOnce = useCallback(async () => {
    try {
      const s = await apiClient.getPrScanStatus();
      if (s?.status === 'completed' && s.result) {
        setResult(s.result);
        setRunning(false);
        setError(null);
        onCompleteRef.current?.(s.result);
      } else if (s?.status === 'running') {
        setError('Scan is still running — results will appear when complete.');
      }
    } catch (err) {
      showErrorToast(err);
    }
  }, []);

  const dismissInterrupted = useCallback(() => {
    clearScanSnapshot('prScan', orgIdRef.current ?? '');
    setInterrupted(false);
  }, []);

  const reconnect = useCallback(() => {
    cancelledRef.current = false;
    setInterrupted(false);
    setRunning(true);
    startPolling();
  }, [startPolling]);

  return { start, cancel, reset, resetStallTimer, checkOnce, dismissInterrupted, reconnect, phase, progress, result, error, partial, partialReason, stalled, stallLevel, running, interrupted, lastSnapshot, cancelling, startedAt, ttlExpiresAt, wasAbandoned, abandonReason, actorId };
}

'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { AlertCircle, Check, Loader2, X, XCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { apiClient } from '@/lib/api-client';
import { toast } from 'sonner';
import type { SwitchPhase, SwitchStatusResponse } from '@tinyops/shared';

type UIPhase = 'confirm' | 'running' | 'complete' | 'error';

interface RepoSwitchConfirmProps {
  currentRepo: string;
  newRepo: string;
  onConfirm: () => void;
  onCancel: () => void;
  onSwitchingChange: (switching: boolean) => void;
  onNavigateToRecovery?: () => void;
}

const STEP_PHASES: readonly SwitchPhase[] = ['validating', 'deactivating', 'activating', 'scanning'];

const PHASE_LABELS: Record<string, string> = {
  validating: 'Verifying repository access',
  deactivating: 'Pausing monitoring',
  activating: 'Setting up rules',
  scanning: 'Checking open PRs',
};

function getPhaseLabel(phase: SwitchPhase, newRepo: string, currentRepo: string, scanned?: number, total?: number): string {
  switch (phase) {
    case 'validating': return 'Verifying repository access...';
    case 'deactivating': return `Pausing monitoring on ${currentRepo.split('/')[1] || currentRepo}...`;
    case 'activating': return `Setting up rules for ${newRepo.split('/')[1] || newRepo}...`;
    case 'scanning':
      if (scanned !== undefined && total !== undefined && total > 0) {
        return `Checking ${scanned} of ${total} open PRs...`;
      }
      return 'Checking open PRs...';
    case 'complete': return 'Switch complete';
    case 'failed': return 'Switch failed';
  }
}

function getPollInterval(elapsedMs: number): number {
  if (elapsedMs < 5000) return 1000;
  if (elapsedMs < 20000) return 2000;
  return 3000;
}

export function RepoSwitchConfirm({
  currentRepo,
  newRepo,
  onConfirm,
  onCancel,
  onSwitchingChange,
  onNavigateToRecovery,
}: RepoSwitchConfirmProps) {
  const [uiPhase, setUiPhase] = useState<UIPhase>('confirm');
  const [serverPhase, setServerPhase] = useState<SwitchPhase>('validating');
  const [error, setError] = useState<string | null>(null);
  const [rollbackFailure, setRollbackFailure] = useState(false);
  const [scanPartial, setScanPartial] = useState(false);
  const [scanPartialReason, setScanPartialReason] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);
  const [stalled, setStalled] = useState(false);
  const [scanScanned, setScanScanned] = useState(0);
  const [scanTotal, setScanTotal] = useState(0);

  const abortRef = useRef<AbortController | null>(null);
  const pollCleanupRef = useRef<(() => void) | null>(null);
  const startTimeRef = useRef(0);
  const lastPhaseChangeRef = useRef({ phase: 'validating' as string, at: Date.now() });
  const pollFailCountRef = useRef(0);
  const staleCompletionCountRef = useRef(0);
  const shouldReduceMotion = useReducedMotion();
  const onConfirmRef = useRef(onConfirm);
  onConfirmRef.current = onConfirm;

  useEffect(() => {
    onSwitchingChange(uiPhase === 'running');
  }, [uiPhase, onSwitchingChange]);

  useEffect(() => {
    return () => { pollCleanupRef.current?.(); abortRef.current?.abort(); };
  }, []);

  const updateFromStatus = useCallback((status: SwitchStatusResponse) => {
    if (status.phase && status.phase !== lastPhaseChangeRef.current.phase) {
      lastPhaseChangeRef.current = { phase: status.phase, at: Date.now() };
      setStalled(false);
    }
    setServerPhase(status.phase);

    // Progress: slow ramp for pre-scan, real for scanning
    const elapsed = (Date.now() - startTimeRef.current) / 1000;
    const phaseIdx = STEP_PHASES.indexOf(status.phase);
    const phaseFloor = phaseIdx >= 0 ? (phaseIdx / STEP_PHASES.length) * 50 : 0;
    const ramp = Math.min(50, elapsed * 1);

    if (status.phase === 'scanning' && status.progress?.scanProgress) {
      const { scanned, total } = status.progress.scanProgress;
      setScanScanned(scanned);
      setScanTotal(total);
      const scanPct = total > 0 ? (scanned / total) * 40 : 0;
      setProgress(Math.max(phaseFloor, 50 + scanPct));
    } else if (status.phase === 'complete') {
      setProgress(100);
    } else {
      setProgress(Math.max(ramp, phaseFloor));
    }

    // Stall detection (15s foreground time)
    if (Date.now() - lastPhaseChangeRef.current.at > 15_000) {
      setStalled(true);
    }

    pollFailCountRef.current = 0;
  }, []);

  const startPolling = useCallback(() => {
    const controller = new AbortController();
    abortRef.current = controller;
    startTimeRef.current = Date.now();
    lastPhaseChangeRef.current = { phase: 'validating', at: Date.now() };

    let timer: ReturnType<typeof setTimeout>;
    let cancelled = false;

    const poll = async () => {
      if (cancelled) return;
      try {
        const s = await apiClient.getPrSwitchStatus();
        if (cancelled) return;
        if (s.status === 'not_found') {
          timer = setTimeout(poll, 2000);
          return;
        }

        updateFromStatus(s);

        if (s.status === 'completed') {
          if (s.targetRepo && s.targetRepo !== newRepo) {
            staleCompletionCountRef.current++;
            if (staleCompletionCountRef.current >= 3) {
              setStalled(true);
            }
            timer = setTimeout(poll, 2000);
            return;
          }
          if (s.result?.partial) {
            setScanPartial(true);
            setScanPartialReason(s.result.partialReason ?? null);
          }
          setUiPhase('complete');
          await new Promise((r) => setTimeout(r, shouldReduceMotion ? 100 : 600));
          onConfirmRef.current();
          return;
        }

        if (s.status === 'abandoned') {
          setError(s.error ?? 'Switch was automatically stopped due to timeout.');
          setUiPhase('error');
          return;
        }

        if (s.status === 'failed') {
          setError(s.error ?? 'Switch failed');
          setRollbackFailure(s.details?.rollbackFailed === true);
          setUiPhase('error');
          return;
        }
      } catch {
        pollFailCountRef.current++;
        if (pollFailCountRef.current >= 3) {
          setError('Connection lost. The switch may still be processing.');
          setUiPhase('error');
          return;
        }
      }

      // Adaptive hard timeout
      const elapsed = Date.now() - startTimeRef.current;
      const isScanning = lastPhaseChangeRef.current.phase === 'scanning';
      const hardTimeout = isScanning ? 90_000 : 45_000;
      if (elapsed > hardTimeout) {
        setError('This is taking longer than expected. The switch is still processing on the server.');
        setUiPhase('error');
        return;
      }

      if (!cancelled) {
        timer = setTimeout(poll, getPollInterval(Date.now() - startTimeRef.current));
      }
    };

    timer = setTimeout(poll, 1000);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [updateFromStatus, shouldReduceMotion]);

  // Visibility change handler
  useEffect(() => {
    if (uiPhase !== 'running') return;
    const handler = () => {
      if (document.visibilityState === 'visible') {
        lastPhaseChangeRef.current.at = Date.now();
        setStalled(false);
        apiClient.getPrSwitchStatus().then((s) => {
          if (s && 'switchId' in s) updateFromStatus(s as SwitchStatusResponse);
        }).catch((e) => {
          console.error(e);
          // intentional: stall detection (lastPhaseChangeRef) already provides visual feedback;
          // existing polling picks up status within seconds
        });
      }
    };
    document.addEventListener('visibilitychange', handler);
    return () => document.removeEventListener('visibilitychange', handler);
  }, [uiPhase, updateFromStatus]);

  const handleSwitch = async () => {
    setUiPhase('running');
    setProgress(0);
    setServerPhase('validating');

    try {
      const response = await apiClient.startPrSwitch(newRepo);
      if (response.targetRepo && response.targetRepo !== newRepo) {
        toast.info(`A switch to ${response.targetRepo.split('/')[1] || response.targetRepo} is already in progress`);
      }
      pollCleanupRef.current = startPolling();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Something went wrong. Please try again.';
      setError(message);
      setUiPhase('error');
    }
  };

  const handleClose = () => {
    pollCleanupRef.current?.();
    abortRef.current?.abort();
    onCancel();
  };

  const handleContinueInBackground = () => {
    pollCleanupRef.current?.();
    abortRef.current?.abort();
    onConfirmRef.current();
  };

  // ── Error state ────────────────────────────────────────────────────

  if (uiPhase === 'error') {
    const isScanFailure = scanPartial || (serverPhase === 'scanning' || serverPhase === 'complete');
    return (
      <motion.div
        initial={shouldReduceMotion ? false : { opacity: 0, x: 20 }}
        animate={{ opacity: 1, x: 0 }}
        className="p-4"
      >
        <div className="flex items-start gap-3" role="alert" aria-live="assertive">
          <AlertCircle className="h-5 w-5 text-danger shrink-0 mt-0.5" />
          <div className="space-y-2">
            <p className="text-sm font-medium text-content-primary">
              {isScanFailure ? 'Repo switched — scan incomplete' : 'Switch failed'}
            </p>
            <p className="text-xs text-content-tertiary">{error}</p>
            {isScanFailure && (
              <p className="text-xs text-content-tertiary">
                Monitoring is active. Results will appear when the next scan completes.
              </p>
            )}
            <div className="flex gap-2 pt-1">
              <Button size="sm" variant="secondary" onClick={handleClose}>
                Close
              </Button>
              {rollbackFailure ? (
                <Button
                  size="sm"
                  onClick={() => {
                    handleClose();
                    onNavigateToRecovery?.();
                  }}
                >
                  Re-activate monitoring
                </Button>
              ) : !isScanFailure ? (
                <Button size="sm" onClick={handleSwitch}>
                  Retry
                </Button>
              ) : null}
            </div>
          </div>
        </div>
      </motion.div>
    );
  }

  // ── Running state ──────────────────────────────────────────────────

  if (uiPhase === 'running' || uiPhase === 'complete') {
    const phaseLabel = getPhaseLabel(serverPhase, newRepo, currentRepo, scanScanned, scanTotal);
    const barColor = scanPartial ? 'bg-warning' : 'bg-accent';
    const barPct = scanPartial ? Math.min(progress, 85) : progress;
    const isMutating = serverPhase === 'deactivating' || serverPhase === 'activating';

    return (
      <motion.div
        initial={shouldReduceMotion ? false : { opacity: 0, x: 20 }}
        animate={{ opacity: 1, x: 0 }}
        className="p-4 space-y-3"
      >
        <p className="text-sm font-medium text-content-primary">
          Switching to {newRepo.split('/')[1] || newRepo}...
        </p>

        {/* Progress bar */}
        <div
          className="h-1 rounded-full bg-surface-tertiary overflow-hidden"
          role="progressbar"
          aria-valuenow={Math.round(barPct)}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuetext={`${Math.round(barPct)}% — ${phaseLabel}`}
          aria-label="Switch progress"
        >
          <motion.div
            className={`h-full rounded-full ${barColor}`}
            animate={{ width: `${barPct}%` }}
            transition={{ duration: 0.5, ease: 'linear' }}
          />
        </div>

        {/* Steps */}
        <div className="space-y-2" aria-live="polite">
          {STEP_PHASES.map((stepPhase) => {
            const currentIdx = STEP_PHASES.indexOf(serverPhase);
            const stepIdx = STEP_PHASES.indexOf(stepPhase);
            const isDone = stepIdx < currentIdx || serverPhase === 'complete';
            const isActive = stepPhase === serverPhase;
            const isFailed = serverPhase === 'failed' && stepPhase === lastPhaseChangeRef.current.phase;

            return (
              <div key={stepPhase} className="flex items-center gap-2" aria-current={isActive ? 'step' : undefined}>
                {isDone ? (
                  <motion.div
                    initial={shouldReduceMotion ? false : { scale: 0 }}
                    animate={{ scale: 1 }}
                    transition={{ type: 'spring', stiffness: 300, damping: 22 }}
                  >
                    <Check className="h-3.5 w-3.5 text-success" />
                  </motion.div>
                ) : isFailed ? (
                  <X className="h-3.5 w-3.5 text-danger" />
                ) : isActive ? (
                  <Loader2 className="h-3.5 w-3.5 text-content-tertiary animate-spin" />
                ) : (
                  <div className="h-3.5 w-3.5 rounded-full border border-surface-tertiary" />
                )}
                <span className={isDone ? 'text-xs text-content-secondary' : isActive ? 'text-xs text-content-primary' : 'text-xs text-content-tertiary'}>
                  {PHASE_LABELS[stepPhase]}
                </span>
              </div>
            );
          })}
        </div>

        <p className="text-xs text-content-tertiary">{phaseLabel}</p>

        {/* Stall notice */}
        {stalled && (
          <motion.div
            initial={shouldReduceMotion ? false : { opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            transition={{ duration: 0.2 }}
            className="space-y-2"
            aria-live="polite"
          >
            <div className="text-xs text-content-secondary flex items-center gap-2">
              <span>Taking longer than expected.</span>
              <button
                onClick={() => { setStalled(false); lastPhaseChangeRef.current.at = Date.now(); }}
                className="text-content-secondary hover:text-content-primary font-medium"
              >
                Keep waiting
              </button>
            </div>
            {serverPhase !== 'validating' && (
              <div className="space-y-1.5">
                {(serverPhase === 'deactivating' || serverPhase === 'activating') && (
                  <p className="text-2xs text-amber-500">
                    Stopping mid-switch may leave monitoring paused. You can re-activate from the PR Health page.
                  </p>
                )}
                <SwitchCancelButton onCancel={async () => {
                  try {
                    const result = await apiClient.forceCancelSwitch();
                    if (result.rollbackAdvice) {
                      toast.warning(result.rollbackAdvice);
                    } else {
                      toast.success('Switch stopped. You can switch repos again.');
                    }
                    handleClose();
                  } catch {
                    toast.error('Failed to stop switch. It will auto-clear within 10 minutes.');
                  }
                }} />
              </div>
            )}
          </motion.div>
        )}

        {/* Cancel / Close / Continue in background */}
        <div className="pt-1">
          {serverPhase === 'validating' ? (
            <Button size="sm" variant="ghost" onClick={handleClose}>
              Cancel
            </Button>
          ) : serverPhase === 'scanning' ? (
            <div className="space-y-1">
              <Button size="sm" variant="ghost" onClick={handleContinueInBackground}>
                Continue in background
              </Button>
              <p className="text-2xs text-content-tertiary">Results will appear on your dashboard when ready.</p>
            </div>
          ) : isMutating ? (
            <Button size="sm" variant="ghost" onClick={handleClose}>
              Close
            </Button>
          ) : null}
        </div>
      </motion.div>
    );
  }

  // ── Confirm state ──────────────────────────────────────────────────

  return (
    <motion.div
      initial={shouldReduceMotion ? false : { opacity: 0, x: 20 }}
      animate={{ opacity: 1, x: 0 }}
      className="p-4 space-y-3"
    >
      <p className="text-sm font-medium text-content-primary">
        Switch to {newRepo.split('/')[1] || newRepo}?
      </p>
      <div className="space-y-1.5">
        <p className="text-xs text-content-tertiary">
          This will stop monitoring{' '}
          <span className="text-content-secondary">{currentRepo}</span>.
        </p>
        <p className="text-xs text-content-tertiary">
          Historical findings are preserved — you can switch back anytime.
        </p>
        <p className="text-xs text-warning/80">
          Custom thresholds will reset to defaults.
        </p>
        <p className="text-2xs text-content-tertiary/60 pt-0.5">
          You can switch repos once every 5 minutes.
        </p>
      </div>
      <div className="flex gap-2 pt-1">
        <Button size="sm" variant="secondary" onClick={onCancel}>
          Cancel
        </Button>
        <Button size="sm" onClick={handleSwitch}>
          Switch & Scan
        </Button>
      </div>
    </motion.div>
  );
}

function SwitchCancelButton({ onCancel }: { onCancel: () => Promise<void> }) {
  const [confirm, setConfirm] = useState(false);
  const [loading, setLoading] = useState(false);
  return (
    <Button
      size="sm"
      variant={confirm ? 'danger' : 'secondary'}
      disabled={loading}
      onClick={async () => {
        if (!confirm) { setConfirm(true); return; }
        setLoading(true);
        try { await onCancel(); } finally { setLoading(false); setConfirm(false); }
      }}
    >
      <XCircle className="h-3 w-3 mr-1.5" />
      {loading ? 'Stopping...' : confirm ? 'Click again to confirm' : 'Cancel operation'}
    </Button>
  );
}

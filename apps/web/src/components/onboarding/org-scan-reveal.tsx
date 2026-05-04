'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { Check, AlertTriangle, AlertCircle, ChevronDown, Shield, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { apiClient } from '@/lib/api-client';
import type { OrgScanResult, OrgScanFinding, ScanPhase, ScanStatusResponse } from '@tinyops/shared';
import { RepoConstellation, type RepoNode } from './repo-constellation';
import { getScanMessage } from './scan-message';
import { saveScanSnapshot, getScanSnapshot, clearScanSnapshot } from '@/lib/scan-snapshot';

interface OrgScanRevealProps {
  orgId: string;
  resuming?: boolean;
  onComplete: (result: OrgScanResult) => void;
  onCancel: () => void;
}

const POLL_INTERVALS = {
  initial: 1000,
  standard: 3000,
  slow: 5000,
};

const PHASE_ORDER: readonly ScanPhase[] = ['connecting', 'discovering', 'scanning', 'analyzing', 'complete', 'failed'];

const PHASE_LABELS = [
  { key: 'connecting' as const, label: 'Connect' },
  { key: 'discovering' as const, label: 'Discover' },
  { key: 'scanning' as const, label: 'Scan' },
  { key: 'analyzing' as const, label: 'Analyze' },
];

function getPollInterval(elapsedMs: number) {
  if (elapsedMs < 5000) return POLL_INTERVALS.initial;
  if (elapsedMs < 30000) return POLL_INTERVALS.standard;
  return POLL_INTERVALS.slow;
}

function getProgressMessage(
  reconnecting: boolean,
  slow: boolean,
  progress: number,
  scanProgress: ScanStatusResponse['progress'],
  phase: ScanPhase,
): string {
  if (reconnecting) return 'Waiting for the scan to respond...';
  if (slow && progress < 90) {
    if (scanProgress && scanProgress.total > 0) {
      return `Working through ${scanProgress.total} repositories. ${scanProgress.scanned} checked so far.`;
    }
    return 'Scanning a larger account. This might take a moment...';
  }
  return getScanMessage(phase, scanProgress);
}

export function OrgScanReveal({ orgId, resuming = false, onComplete, onCancel }: OrgScanRevealProps) {
  const [progress, setProgress] = useState(2);
  const [phase, setPhase] = useState<ScanPhase>('connecting');
  const [visibleFindings, setVisibleFindings] = useState<OrgScanFinding[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [errorAction, setErrorAction] = useState<'back' | 'reconnect'>('back');
  const [scanResult, setScanResult] = useState<OrgScanResult | null>(null);
  const [slow, setSlow] = useState(false);
  const [stalled, setStalled] = useState(false);
  const [zeroFindingsAck, setZeroFindingsAck] = useState(false);
  const [expandedFinding, setExpandedFinding] = useState<string | null>(null);
  const [scanProgress, setScanProgress] = useState<ScanStatusResponse['progress']>(null);
  const [constellationNodes, setConstellationNodes] = useState<RepoNode[]>([]);
  const [reconnecting, setReconnecting] = useState(false);
  const [showNavigateAway, setShowNavigateAway] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const completeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const shouldReduceMotion = useReducedMotion();
  const scanStarted = useRef(false);
  const scanStartTime = useRef(Date.now());
  const scanAbsoluteStartRef = useRef(Date.now());
  const lastProgressChange = useRef({ scanned: 0, at: Date.now() });
  const notFoundCountRef = useRef(0);
  const HARD_TIMEOUT_MS = 5 * 60 * 1000;

  const handleScanError = useCallback((e: Error) => {
    const msg = e.message ?? 'Scan failed';
    if (!navigator.onLine || msg.includes('Failed to fetch') || msg.includes('NetworkError')) {
      setError('Connection lost. Check your internet and try again.');
      setErrorAction('back');
    } else if (msg.includes('token expired') || msg.includes('401') || msg.includes('403')) {
      if (msg.includes('401') || msg.includes('token expired')) {
        setError('Your GitHub token has expired. Please reconnect.');
        setErrorAction('reconnect');
      } else {
        setError('Org scanning requires admin access. Ask your org owner to run this, or try a pack setup instead.');
        setErrorAction('back');
      }
    } else if (msg.includes('rate limit') || msg.includes('429')) {
      setError('GitHub rate limit reached. Try again in a few minutes.');
      setErrorAction('back');
    } else if (msg.includes('not connected') || msg.includes('Not Found')) {
      setError('GitHub is not connected. Please connect your account first.');
      setErrorAction('back');
    } else {
      setError(msg);
      setErrorAction('back');
    }
  }, []);

  const handleScanComplete = useCallback((result: OrgScanResult) => {
    setProgress(100);
    setScanResult(result);

    if (result.findings.length > 0) {
      const finalNodes: RepoNode[] = result.findings.slice(0, 20).map((f, i) => ({
        id: `f-${i}`,
        name: f.repo,
        status: f.severity === 'critical' ? 'unprotected' as const :
                f.severity === 'warning' ? 'partial' as const : 'protected' as const,
      }));
      setConstellationNodes(finalNodes);
    }

    if (result.findings.length === 0) {
      setZeroFindingsAck(true);
      setTimeout(() => onComplete(result), 2000);
      return;
    }

    const staggerDelay = shouldReduceMotion ? 0 : 400;
    const maxStagger = 8;
    const revealFindings = async () => {
      for (let i = 0; i < Math.min(result.findings.length, maxStagger); i++) {
        await new Promise((r) => setTimeout(r, staggerDelay));
        setVisibleFindings((prev) => [...prev, result.findings[i]]);
      }
      if (result.findings.length > maxStagger) {
        setVisibleFindings(result.findings);
      }
      completeTimerRef.current = setTimeout(() => onComplete(result), 1000);
    };
    revealFindings();
  }, [onComplete, shouldReduceMotion]);

  const runScan = useCallback(async () => {
    const abortController = new AbortController();
    abortRef.current = abortController;
    scanStartTime.current = Date.now();

    try {
      const existingStatus = await apiClient.pollScanState();
      if (existingStatus.status === 'completed' && existingStatus.result) {
        handleScanComplete(existingStatus.result);
        return;
      }
      if (existingStatus.status === 'running') {
        if (existingStatus.phase) setPhase(existingStatus.phase);
        return;
      }

      const response = await apiClient.startScan();
      if (response.status === 'cached') {
        const status = await apiClient.pollScanState();
        if (status.result) {
          handleScanComplete(status.result);
        }
      }
    } catch (e: unknown) {
      if ((e as Error).name === 'AbortError') return;
      handleScanError(e as Error);
    }
  }, [handleScanComplete, handleScanError]);

  useEffect(() => {
    if (scanResult || error) return;

    let timer: ReturnType<typeof setTimeout>;
    let cancelled = false;
    const slowTimer = setTimeout(() => setSlow(true), 8000);

    const poll = async () => {
      try {
        const status = await apiClient.pollScanState();
        if (cancelled) return;

        if (status.status !== 'not_found') {
          notFoundCountRef.current = 0;
          setReconnecting(false);
          setScanProgress(status.progress);
          setPhase(status.phase);

          if (orgId && status.progress) {
            saveScanSnapshot('orgScan', orgId, {
              phase: status.phase,
              scanned: status.progress.scanned,
              total: status.progress.total,
              timestamp: Date.now(),
              startTime: scanAbsoluteStartRef.current,
            });
          } else if (orgId && status.status === 'running') {
            const existing = getScanSnapshot('orgScan', orgId);
            if (existing) {
              const { version: _, ...rest } = existing;
              saveScanSnapshot('orgScan', orgId, { ...rest, timestamp: Date.now() });
            }
          }

          if (status.progress && status.progress.total > 0 && status.progress.scanned > 0) {
            setProgress(Math.max(15, Math.min(90, (status.progress.scanned / status.progress.total) * 90)));
          } else {
            const elapsedSec = (Date.now() - scanStartTime.current) / 1000;
            if (status.phase === 'connecting') {
              setProgress(Math.min(8, 2 + elapsedSec * 1.5));
            } else if (status.phase === 'discovering') {
              setProgress(Math.min(14, 8 + elapsedSec * 0.3));
            } else if (status.phase === 'scanning') {
              setProgress(15);
            }
          }

          if (status.progress && status.progress.recentRepos.length > 0) {
            const nodes: RepoNode[] = status.progress.recentRepos.map((name, i) => ({
              id: `r-${i}`,
              name,
              status: i < status.progress!.scanned
                ? 'partial' as const
                : i === status.progress!.scanned
                  ? 'scanning' as const
                  : 'queued' as const,
            }));
            setConstellationNodes(nodes);
          }

          if (status.phase === 'scanning' && status.progress) {
            const stallThreshold = status.progress.total > 30 ? 30_000 : 15_000;
            if (status.progress.scanned !== lastProgressChange.current.scanned) {
              lastProgressChange.current = { scanned: status.progress.scanned, at: Date.now() };
              setStalled(false);
            } else if (Date.now() - lastProgressChange.current.at > stallThreshold) {
              setStalled(true);
            }
          }

          if (status.status === 'completed' && status.result) {
            if (orgId) clearScanSnapshot('orgScan', orgId);
            clearTimeout(slowTimer);
            handleScanComplete(status.result);
            return;
          }

          if (status.status === 'failed') {
            if (orgId) clearScanSnapshot('orgScan', orgId);
            clearTimeout(slowTimer);
            handleScanError(new Error(status.error ?? 'Scan failed'));
            return;
          }
        } else {
          notFoundCountRef.current++;
          setReconnecting(true);

          if (Date.now() - scanAbsoluteStartRef.current > HARD_TIMEOUT_MS) {
            if (orgId) clearScanSnapshot('orgScan', orgId);
            clearTimeout(slowTimer);
            setReconnecting(false);
            handleScanError(new Error('We lost the scan connection. Go back and start a new scan.'));
            return;
          }

          if (notFoundCountRef.current >= 3) {
            const snapshot = getScanSnapshot('orgScan', orgId);
            if (snapshot) {
              setScanProgress({ total: snapshot.total, scanned: snapshot.scanned, currentRepo: '', recentRepos: [] });
            }
          }

          if (!scanProgress) {
            const elapsedSec = (Date.now() - scanStartTime.current) / 1000;
            setProgress(Math.min(8, 2 + elapsedSec * 1.5));
          }
        }
      } catch { /* non-critical polling error */ }

      if (!cancelled) {
        const elapsed = Date.now() - scanStartTime.current;
        timer = setTimeout(poll, getPollInterval(elapsed));
      }
    };

    timer = setTimeout(poll, POLL_INTERVALS.initial);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      clearTimeout(slowTimer);
    };
  }, [scanResult, error, handleScanComplete, handleScanError, orgId]);

  useEffect(() => {
    const handler = () => {
      if (document.visibilityState === 'visible' && !scanResult) {
        apiClient.pollScanState().then(s => {
          if (s.status !== 'not_found') {
            notFoundCountRef.current = 0;
            setReconnecting(false);
            if (s.progress) setScanProgress(s.progress);
            if (s.phase) setPhase(s.phase);
          }
        }).catch((e) => { console.error(e); });
      }
    };
    document.addEventListener('visibilitychange', handler);
    return () => document.removeEventListener('visibilitychange', handler);
  }, [scanResult]);

  useEffect(() => {
    if (orgId) {
      const snapshot = getScanSnapshot('orgScan', orgId);
      if (snapshot?.startTime) {
        scanAbsoluteStartRef.current = snapshot.startTime;
      }
    }
  }, [orgId]);

  useEffect(() => {
    if (scanStarted.current) return;
    scanStarted.current = true;
    if (!resuming) {
      runScan();
    }
    return () => {
      abortRef.current?.abort();
      if (completeTimerRef.current) clearTimeout(completeTimerRef.current);
    };
  }, [runScan, resuming]);

  useEffect(() => {
    if (scanResult || error) return;
    if (!scanStarted.current) return;
    if (phase === 'analyzing' || phase === 'complete') return;
    const timer = setTimeout(() => setShowNavigateAway(true), 30_000);
    return () => clearTimeout(timer);
  }, [scanResult, error, phase]);

  const CONCURRENT_SCANS = 5;
  const AVG_SECONDS_PER_REPO = 1.2;
  const elapsed = Math.floor((Date.now() - scanStartTime.current) / 1000);
  const estimatedTotal = scanProgress ? Math.ceil((scanProgress.total / CONCURRENT_SCANS) * AVG_SECONDS_PER_REPO) : 0;
  const remaining = Math.max(0, estimatedTotal - elapsed);

  if (error && (!scanProgress || scanProgress.scanned === 0)) {
    return (
      <div className="text-center py-12">
        <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-danger/10 border border-danger/20 mx-auto mb-4">
          <AlertCircle className="h-6 w-6 text-danger" />
        </div>
        <p className="text-sm text-danger mb-2">{error}</p>
        <div className="flex gap-3 justify-center mt-4">
          <Button variant="secondary" size="sm" onClick={onCancel}>
            {errorAction === 'reconnect' ? 'Reconnect GitHub' : 'Back to options'}
          </Button>
        </div>
      </div>
    );
  }

  if (scanResult && scanResult.summary.totalRepos === 0) {
    return (
      <div className="text-center py-12">
        <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-warning/10 border border-warning/20 mx-auto mb-4">
          <AlertTriangle className="h-6 w-6 text-warning" />
        </div>
        <h3 className="text-lg font-semibold text-content-primary mb-1">No repositories found</h3>
        <p className="text-sm text-content-tertiary mb-6 max-w-sm mx-auto">
          We couldn&apos;t find any repositories accessible to your GitHub token.
          Make sure your token has access to at least one repo.
        </p>
        <div className="flex gap-3 justify-center">
          <Button variant="secondary" size="sm" onClick={onCancel}>Back to options</Button>
        </div>
      </div>
    );
  }

  if (scanResult && zeroFindingsAck && scanResult.summary.totalRepos > 0) {
    return (
      <div className="text-center py-12 relative">
        <div
          className="absolute top-0 left-1/2 -translate-x-1/2 w-[300px] h-[200px] pointer-events-none"
          style={{ background: 'radial-gradient(ellipse at center, rgba(34,197,94,0.08) 0%, transparent 70%)' }}
        />
        {/* Concentric circles geometric illustration */}
        <div className="relative w-24 h-24 mx-auto mb-4">
          <div className="absolute inset-0 rounded-full border border-success/10" />
          <div className="absolute inset-[15%] rounded-full border border-success/20" />
          <div className="absolute inset-[30%] rounded-full border border-success/30 border-dashed" />
          <div className="absolute inset-0 flex items-center justify-center">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-success/10 border border-success/20">
              <Shield className="h-5 w-5 text-success" />
            </div>
          </div>
        </div>
        <h3 className="text-lg font-semibold text-content-primary mb-1 relative">All clear</h3>
        <p className="text-sm text-content-tertiary max-w-sm mx-auto relative">
          No issues found across {scanResult.summary.reposScanned} repositories.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {!scanResult && (
        <div className="space-y-8">
          {/* Constellation */}
          <div aria-hidden="true">
            {constellationNodes.length > 0 && (
              <RepoConstellation nodes={constellationNodes} reconnecting={reconnecting} />
            )}
          </div>

          {/* Progress section */}
          <div className="space-y-5">
            <h3 className="text-base font-semibold text-content-primary tracking-tight">
              {scanProgress
                ? `Scanning ${scanProgress.scanned} of ${scanProgress.total} repositories...`
                : 'Scanning your repositories...'}
            </h3>

            {/* Phase indicator as styled pills */}
            <div className="flex items-center gap-2" role="group" aria-label="Scan phases">
              {PHASE_LABELS.map((p, i) => {
                const currentIdx = PHASE_ORDER.indexOf(phase);
                const thisIdx = PHASE_ORDER.indexOf(p.key);
                const isActive = p.key === phase;
                const isPast = thisIdx < currentIdx || phase === 'complete' || phase === 'failed';

                return (
                  <div key={p.key} className="flex items-center gap-2">
                    <span
                      className={cn(
                        'text-xs px-3 py-1.5 rounded-full border transition-all duration-300',
                        isActive && 'bg-accent/10 border-accent/30 text-accent font-medium',
                        isPast && !isActive && 'border-edge/50 text-content-secondary',
                        !isActive && !isPast && 'border-edge/30 text-content-tertiary/40',
                      )}
                      aria-current={isActive ? 'step' : undefined}
                    >
                      {p.label}
                    </span>
                    {i < PHASE_LABELS.length - 1 && (
                      <div className={cn('h-px w-4', isPast ? 'bg-accent/40' : 'bg-edge/20')} />
                    )}
                  </div>
                );
              })}
            </div>

            {/* Progress bar */}
            <div className="h-2 rounded-full bg-edge/20 overflow-hidden" role="progressbar" aria-valuenow={Math.round(progress)} aria-valuemin={0} aria-valuemax={100} aria-label="Scan progress">
              <motion.div
                className="h-full bg-gradient-to-r from-accent to-accent-hover rounded-full"
                animate={{
                  width: `${progress}%`,
                  opacity: !shouldReduceMotion && (phase === 'connecting' || phase === 'discovering' || phase === 'analyzing')
                    ? [1, 0.6, 1]
                    : 1,
                }}
                transition={{
                  width: { duration: 0.5, ease: 'linear' },
                  opacity: { duration: 1.2, repeat: Infinity, ease: 'easeInOut' },
                }}
              />
            </div>

            <p className="text-sm text-content-tertiary">
              {getProgressMessage(reconnecting, slow, progress, scanProgress, phase)}
            </p>
            {scanProgress && remaining > 0 && progress < 80 && !slow && !reconnecting && (
              <p className="text-xs text-content-tertiary/50">~{remaining}s remaining</p>
            )}

            {(() => {
              const activeBanner: 'reconnecting' | 'stalled' | 'navigate-away' | null =
                reconnecting && !error ? 'reconnecting'
                : stalled && !error && !reconnecting ? 'stalled'
                : showNavigateAway && !scanResult && !error && !reconnecting && !stalled ? 'navigate-away'
                : null;
              return (
                <AnimatePresence mode="wait">
                  {activeBanner === 'reconnecting' && (
                    <motion.div
                      key="reconnecting"
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: 'auto' }}
                      exit={{ opacity: 0, height: 0 }}
                      transition={{ duration: 0.25 }}
                      className="flex items-center gap-3 rounded-xl border border-accent/20 bg-accent/5 px-3 py-2 sm:px-4 sm:py-3 overflow-hidden"
                      aria-live="polite"
                    >
                      <Loader2 className="h-4 w-4 text-accent animate-spin shrink-0" />
                      <div className="flex-1">
                        <span className="text-sm text-content-secondary">Waiting for the scan to respond...</span>
                        <p className="text-xs text-content-tertiary mt-0.5">
                          {notFoundCountRef.current > 6
                            ? 'Still checking. If nothing appears soon, try refreshing the page.'
                            : 'If this continues, try refreshing the page.'}
                        </p>
                      </div>
                    </motion.div>
                  )}
                  {activeBanner === 'stalled' && (
                    <motion.div
                      key="stalled"
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: 'auto' }}
                      exit={{ opacity: 0, height: 0 }}
                      transition={{ duration: 0.25 }}
                      className="flex items-center gap-3 rounded-xl border border-warning/20 px-3 py-2 sm:px-4 sm:py-3 overflow-hidden"
                      aria-live="polite"
                    >
                      <AlertTriangle className="h-4 w-4 text-warning shrink-0" />
                      <span className="text-sm text-content-secondary flex-1">
                        This is taking longer than usual. Large organizations take more time to scan.
                      </span>
                      <button
                        onClick={() => {
                          lastProgressChange.current = { scanned: lastProgressChange.current.scanned, at: Date.now() };
                          setStalled(false);
                        }}
                        className="text-xs text-content-secondary hover:text-content-primary font-medium"
                      >
                        Keep waiting
                      </button>
                      <button
                        onClick={() => {
                          setStalled(false);
                          setReconnecting(false);
                          notFoundCountRef.current = 0;
                          lastProgressChange.current = { scanned: lastProgressChange.current.scanned, at: Date.now() };
                        }}
                        className="text-xs text-accent hover:text-accent-muted font-medium"
                      >
                        Refresh status
                      </button>
                    </motion.div>
                  )}
                  {activeBanner === 'navigate-away' && (
                    <motion.div
                      key="navigate-away"
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: 'auto' }}
                      exit={{ opacity: 0, height: 0 }}
                      transition={{ duration: 0.25 }}
                      className="flex items-center gap-3 rounded-xl border border-edge/30 bg-surface-secondary/30 px-3 py-2 sm:px-4 sm:py-3 overflow-hidden"
                      aria-live="polite"
                    >
                      <span className="text-xs text-content-tertiary">
                        You can navigate away. Return to onboarding anytime to see progress.
                      </span>
                    </motion.div>
                  )}
                </AnimatePresence>
              );
            })()}

            {error && scanProgress && scanProgress.scanned > 0 && (
              <div className="rounded-xl border border-danger/20 px-4 py-3" role="alert" aria-live="polite">
                <div className="flex items-start gap-3">
                  <AlertCircle className="h-4 w-4 text-danger shrink-0 mt-0.5" />
                  <div>
                    <p className="text-sm text-danger">{error}</p>
                    <p className="text-xs text-content-tertiary mt-1">{scanProgress.scanned}/{scanProgress.total} repos scanned</p>
                    <div className="flex gap-3 mt-3">
                      <button
                        onClick={() => {
                          setError(null);
                          setStalled(false);
                          scanStarted.current = false;
                          runScan();
                        }}
                        className="text-xs text-accent hover:text-accent-muted font-medium"
                      >
                        Retry
                      </button>
                      <button onClick={onCancel} className="text-xs text-content-secondary hover:text-content-primary">
                        {errorAction === 'reconnect' ? 'Reconnect GitHub' : 'Back to options'}
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}

            <p className="text-xs text-content-tertiary/50 pt-2">
              Checking branch protection rules, required reviews, CI status checks, and CODEOWNERS files. All read-only.
            </p>
            <div className="pt-2">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => { abortRef.current?.abort(); onCancel(); }}
              >
                {slow ? 'Continue without scanning' : 'Cancel'}
              </Button>
            </div>
          </div>
        </div>
      )}

      {scanResult && (
        <div className="space-y-6">
          {/* Results constellation */}
          {constellationNodes.length > 0 && (
            <div aria-hidden="true">
              <RepoConstellation nodes={constellationNodes} reconnecting={reconnecting} />
            </div>
          )}

          {scanResult.partial && scanResult.partialReason && (
            <div className="rounded-xl border border-warning/20 px-4 py-3 text-sm text-warning flex items-center gap-3">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              Scan incomplete. {scanResult.partialReason}
            </div>
          )}

          {scanResult.summary.reposScanned === 0 && scanResult.failedRepos && scanResult.failedRepos.length > 0 ? (
            <div className="text-center py-8">
              <p className="text-sm font-medium text-destructive">Scan failed for all repositories</p>
              <p className="text-xs text-muted-foreground mt-1">{scanResult.partialReason}</p>
              <button onClick={() => runScan()} className="mt-4 text-xs font-medium text-primary hover:underline">
                Retry scan
              </button>
            </div>
          ) : scanResult.failedRepos && scanResult.failedRepos.length > 0 ? (
            <div className="rounded-lg border border-warning/20 bg-warning/5 p-4">
              <details>
                <summary className="cursor-pointer text-sm font-medium text-warning">
                  {scanResult.failedRepos.length} {scanResult.failedRepos.length === 1 ? 'repository' : 'repositories'} could not be scanned
                </summary>
                <dl className="mt-2 space-y-1">
                  {scanResult.failedRepos.map((repo) => (
                    <div key={repo.name} className="flex gap-2 text-xs">
                      <dt className="font-mono text-foreground">{repo.name}</dt>
                      <dd className="text-content-tertiary">{repo.reason}</dd>
                    </div>
                  ))}
                </dl>
              </details>
              {scanResult.failedRepos.some((r) => r.retryable) && (
                <button
                  onClick={() => runScan()}
                  className="mt-3 text-xs font-medium text-primary hover:underline"
                >
                  Retry scan
                </button>
              )}
            </div>
          ) : null}

          {/* Stat cards */}
          <div className="grid grid-cols-3 gap-3">
            {[
              { value: scanResult.summary.issuesFound, label: 'Issues', color: scanResult.summary.issuesFound > 0 ? 'text-danger' : 'text-content-primary' },
              { value: scanResult.summary.unprotectedRepos, label: 'Unprotected', color: scanResult.summary.unprotectedRepos > 0 ? 'text-warning' : 'text-content-primary' },
              { value: scanResult.summary.reposScanned, label: 'Scanned', color: scanResult.summary.reposScanned < scanResult.summary.totalRepos ? 'text-warning' : 'text-accent' },
            ].map(({ value, label, color }) => (
              <div key={label} className="rounded-2xl border border-edge/30 p-5 text-center">
                <p className={cn('text-3xl font-bold tabular-nums', color)}>{value}</p>
                <p className="text-xs text-content-tertiary mt-1.5">{label}</p>
              </div>
            ))}
          </div>

          {/* Findings header */}
          {visibleFindings.length > 0 && (
            <p className="text-xs text-content-tertiary font-medium uppercase tracking-wider pt-2">
              {visibleFindings.length} {visibleFindings.length === 1 ? 'finding' : 'findings'}
            </p>
          )}
        </div>
      )}

      {/* Findings list */}
      <div aria-live="polite" className="space-y-3">
      <AnimatePresence>
        {visibleFindings.map((f, fi) => {
          const severityStyles = {
            critical: {
              card: 'border-danger/30 hover:border-danger/50',
              icon: 'bg-danger/10 border-danger/20',
              badge: 'bg-danger/10 text-danger border-danger/20',
            },
            warning: {
              card: 'border-warning/30 hover:border-warning/50',
              icon: 'bg-warning/10 border-warning/20',
              badge: 'bg-warning/10 text-warning border-warning/20',
            },
            info: {
              card: 'border-success/30 hover:border-success/50',
              icon: 'bg-success/10 border-success/20',
              badge: 'bg-success/10 text-success border-success/20',
            },
          };
          const s = severityStyles[f.severity as keyof typeof severityStyles] ?? {
            card: 'border-edge/30 hover:border-edge',
            icon: 'bg-surface-tertiary/50 border-edge/30',
            badge: 'bg-surface-tertiary/50 text-content-tertiary border-edge/30',
          };

          return (
            <motion.button
              key={f.id}
              initial={shouldReduceMotion ? undefined : { opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.3, delay: shouldReduceMotion ? 0 : fi * 0.06 }}
              className={cn(
                'flex items-start gap-4 rounded-2xl border p-5 w-full text-left transition-all',
                s.card,
              )}
              onClick={() => setExpandedFinding(expandedFinding === f.id ? null : f.id)}
              aria-expanded={expandedFinding === f.id}
            >
              <div className={cn('flex h-10 w-10 items-center justify-center rounded-xl border shrink-0', s.icon)}>
                {f.severity === 'critical' && <AlertCircle className="h-5 w-5 text-danger" />}
                {f.severity === 'warning' && <AlertTriangle className="h-5 w-5 text-warning" />}
                {f.severity === 'info' && <Check className="h-5 w-5 text-success" />}
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 mb-1">
                  <span className="text-sm text-content-primary font-medium leading-snug">{f.title}</span>
                </div>
                <span className={cn('text-[10px] font-medium px-2 py-0.5 rounded-full border inline-block', s.badge)}>
                  {f.severity === 'critical' ? 'Critical' : f.severity === 'warning' ? 'Warning' : 'OK'}
                </span>
                {expandedFinding === f.id && (
                  <motion.div
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: 'auto', opacity: 1 }}
                    className="mt-3 space-y-2"
                  >
                    <p className="text-sm text-content-tertiary leading-relaxed">{f.detail}</p>
                    {f.repoUrl && (
                      <a
                        href={f.repoUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-xs text-accent hover:text-accent-muted inline-block mt-1"
                        onClick={(e) => e.stopPropagation()}
                      >
                        View on GitHub &rarr;
                      </a>
                    )}
                  </motion.div>
                )}
              </div>
              <ChevronDown className={cn(
                'h-4 w-4 text-content-tertiary shrink-0 mt-1 transition-transform',
                expandedFinding === f.id && 'rotate-180',
              )} />
            </motion.button>
          );
        })}
      </AnimatePresence>
      </div>
    </div>
  );
}

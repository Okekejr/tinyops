'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { Check, AlertTriangle, AlertCircle, ChevronDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { apiClient } from '@/lib/api-client';
import type { OrgScanResult, OrgScanFinding, ScanPhase, ScanStatusResponse } from '@tinyops/shared';
import { RepoConstellation, type RepoNode } from './repo-constellation';
import { getScanMessage } from './scan-message';

interface OrgScanRevealProps {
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

export function OrgScanReveal({ onComplete, onCancel }: OrgScanRevealProps) {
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
  const abortRef = useRef<AbortController | null>(null);
  const completeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const shouldReduceMotion = useReducedMotion();
  const scanStarted = useRef(false);
  const scanStartTime = useRef(Date.now());
  const lastProgressChange = useRef({ scanned: 0, at: Date.now() });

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
      if (existingStatus) {
        if (existingStatus.status === 'completed' && existingStatus.result) {
          handleScanComplete(existingStatus.result);
          return;
        }
        if (existingStatus.status === 'running') {
          if (existingStatus.phase) setPhase(existingStatus.phase);
          return;
        }
      }

      const response = await apiClient.startScan();
      if (response.status === 'cached') {
        const status = await apiClient.pollScanState();
        if (status?.result) {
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

        if (status) {
          setScanProgress(status.progress);
          setPhase(status.phase);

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
            if (status.progress.scanned !== lastProgressChange.current.scanned) {
              lastProgressChange.current = { scanned: status.progress.scanned, at: Date.now() };
              setStalled(false);
            } else if (Date.now() - lastProgressChange.current.at > 15_000) {
              setStalled(true);
            }
          }

          if (status.status === 'completed' && status.result) {
            clearTimeout(slowTimer);
            handleScanComplete(status.result);
            return;
          }

          if (status.status === 'failed') {
            clearTimeout(slowTimer);
            handleScanError(new Error(status.error ?? 'Scan failed'));
            return;
          }
        } else {
          const elapsedSec = (Date.now() - scanStartTime.current) / 1000;
          setProgress(Math.min(8, 2 + elapsedSec * 1.5));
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
  }, [scanResult, error, handleScanComplete, handleScanError]);

  useEffect(() => {
    const handler = () => {
      if (document.visibilityState === 'visible' && !scanResult) {
        apiClient.pollScanState().then(s => {
          if (s?.progress) setScanProgress(s.progress);
          if (s?.phase) setPhase(s.phase);
        }).catch((e) => { console.error(e); });
      }
    };
    document.addEventListener('visibilitychange', handler);
    return () => document.removeEventListener('visibilitychange', handler);
  }, [scanResult]);

  useEffect(() => {
    if (scanStarted.current) return;
    scanStarted.current = true;
    runScan();
    return () => {
      abortRef.current?.abort();
      if (completeTimerRef.current) clearTimeout(completeTimerRef.current);
    };
  }, [runScan]);

  const CONCURRENT_SCANS = 5;
  const AVG_SECONDS_PER_REPO = 1.2;
  const elapsed = Math.floor((Date.now() - scanStartTime.current) / 1000);
  const estimatedTotal = scanProgress ? Math.ceil((scanProgress.total / CONCURRENT_SCANS) * AVG_SECONDS_PER_REPO) : 0;
  const remaining = Math.max(0, estimatedTotal - elapsed);

  if (error && (!scanProgress || scanProgress.scanned === 0)) {
    return (
      <div className="text-center py-12">
        <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-danger/10 mx-auto mb-4">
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
        <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-warning/10 mx-auto mb-4">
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
      <div className="text-center py-12">
        <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-success/10 mx-auto mb-4">
          <Check className="h-6 w-6 text-success" />
        </div>
        <h3 className="text-lg font-semibold text-content-primary mb-1">All clear</h3>
        <p className="text-sm text-content-tertiary max-w-sm mx-auto">
          No issues found across {scanResult.summary.reposScanned} repositories.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {!scanResult && (
        <div className="space-y-6">
          <div aria-hidden="true">
            {constellationNodes.length > 0 && (
              <RepoConstellation nodes={constellationNodes} />
            )}
          </div>

          <div className="space-y-4">
            <div className="text-sm font-medium text-content-primary">
              {scanProgress
                ? `Scanning ${scanProgress.scanned} of ${scanProgress.total} repositories...`
                : 'Scanning your repositories...'}
            </div>

            <div className="flex items-center gap-3 text-2xs text-content-tertiary" role="group" aria-label="Scan phases">
              {PHASE_LABELS.map((p) => {
                const currentIdx = PHASE_ORDER.indexOf(phase);
                const thisIdx = PHASE_ORDER.indexOf(p.key);
                const isActive = p.key === phase;
                const isPast = thisIdx < currentIdx || phase === 'complete' || phase === 'failed';

                return (
                  <span
                    key={p.key}
                    className={cn(
                      'transition-colors duration-300',
                      isActive && 'text-content-primary font-medium',
                      isPast && !isActive && 'text-content-secondary',
                    )}
                    aria-current={isActive ? 'step' : undefined}
                  >
                    {p.label}
                  </span>
                );
              })}
            </div>

            <div className="h-1 rounded-full bg-surface-tertiary overflow-hidden" role="progressbar" aria-valuenow={Math.round(progress)} aria-valuemin={0} aria-valuemax={100} aria-label="Scan progress">
              <motion.div
                className="h-full bg-accent rounded-full"
                animate={{
                  width: `${progress}%`,
                  opacity: !shouldReduceMotion && (phase === 'connecting' || phase === 'discovering' || phase === 'analyzing')
                    ? [1, 0.5, 1]
                    : 1,
                }}
                transition={{
                  width: { duration: 0.5, ease: 'linear' },
                  opacity: { duration: 1.2, repeat: Infinity, ease: 'easeInOut' },
                }}
              />
            </div>
            <p className="text-xs text-content-tertiary">
              {slow && progress < 90
                ? (progress > 70
                  ? 'Almost there — checking the last few repos...'
                  : 'Scanning a larger account — this might take a moment...')
                : getScanMessage(phase, scanProgress)}
            </p>
            {scanProgress && remaining > 0 && progress < 80 && (
              <p className="text-2xs text-content-tertiary">~{remaining}s remaining</p>
            )}

            {stalled && !error && (
              <div className="flex items-center gap-2 text-xs text-content-secondary mt-2" aria-live="polite">
                <span>Taking longer than usual.</span>
                <button
                  onClick={() => {
                    lastProgressChange.current = { scanned: lastProgressChange.current.scanned, at: Date.now() };
                    setStalled(false);
                  }}
                  className="text-content-secondary hover:text-content-primary font-medium"
                >
                  Dismiss
                </button>
                <button
                  onClick={() => {
                    abortRef.current?.abort();
                    scanStarted.current = false;
                    setStalled(false);
                    setScanProgress(null);
                    runScan();
                  }}
                  className="text-accent hover:text-accent-muted font-medium"
                >
                  Retry
                </button>
              </div>
            )}

            {error && scanProgress && scanProgress.scanned > 0 && (
              <div className="rounded-lg border border-danger/20 bg-danger/5 px-4 py-3 text-xs text-danger mt-3" role="alert" aria-live="polite">
                <AlertCircle className="h-3.5 w-3.5 inline mr-1.5" />
                {error} ({scanProgress.scanned}/{scanProgress.total} repos scanned)
                <div className="flex gap-2 mt-2">
                  <button
                    onClick={() => {
                      setError(null);
                      setStalled(false);
                      scanStarted.current = false;
                      runScan();
                    }}
                    className="text-accent hover:text-accent-muted font-medium"
                  >
                    Retry
                  </button>
                  <button onClick={onCancel} className="text-content-secondary hover:text-content-primary">
                    {errorAction === 'reconnect' ? 'Reconnect GitHub' : 'Back to options'}
                  </button>
                </div>
              </div>
            )}

            <p className="text-2xs text-content-tertiary mt-4">
              We&apos;ll check branch protection rules, required reviews, CI status checks, and CODEOWNERS files — all read-only.
            </p>
            <div className="mt-4">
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
        <>
          {constellationNodes.length > 0 && (
            <RepoConstellation nodes={constellationNodes} />
          )}

          {scanResult.partial && scanResult.partialReason && (
            <div className="rounded-lg border border-warning/30 bg-warning/5 px-4 py-3 text-xs text-warning">
              <AlertTriangle className="h-3.5 w-3.5 inline mr-1.5" />
              Scan incomplete — {scanResult.partialReason}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <div className="rounded-lg bg-surface-secondary/50 p-3 text-center">
              <p className="text-lg font-semibold text-content-primary">{scanResult.summary.issuesFound}</p>
              <p className="text-2xs text-content-tertiary">Issues</p>
            </div>
            <div className="rounded-lg bg-surface-secondary/50 p-3 text-center">
              <p className="text-lg font-semibold text-content-primary">{scanResult.summary.unprotectedRepos}</p>
              <p className="text-2xs text-content-tertiary">Unprotected</p>
            </div>
            <div className="rounded-lg bg-surface-secondary/50 p-3 text-center">
              <p className="text-lg font-semibold text-content-primary">{scanResult.summary.reposScanned}</p>
              <p className="text-2xs text-content-tertiary">Scanned</p>
            </div>
          </div>
        </>
      )}

      <div aria-live="polite">
      <AnimatePresence>
        {visibleFindings.map((f) => (
          <motion.button
            key={f.id}
            initial={shouldReduceMotion ? undefined : { opacity: 0, x: -8 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 0.3 }}
            className={cn(
              'flex items-start gap-3 py-2.5 rounded-lg bg-surface-secondary/50 w-full text-left',
              f.severity === 'critical' && 'border-l-4 border-l-danger pl-4 pr-3',
              f.severity === 'warning' && 'border-l-4 border-l-warning pl-4 pr-3',
              f.severity === 'info' && 'border-l-4 border-l-success pl-4 pr-3',
              !['critical', 'warning', 'info'].includes(f.severity) && 'px-3',
            )}
            onClick={() => setExpandedFinding(expandedFinding === f.id ? null : f.id)}
            aria-expanded={expandedFinding === f.id}
          >
            <div className="shrink-0 mt-0.5">
              {f.severity === 'critical' && <AlertCircle className="h-4 w-4 text-danger" />}
              {f.severity === 'warning' && <AlertTriangle className="h-4 w-4 text-warning" />}
              {f.severity === 'info' && <Check className="h-4 w-4 text-success" />}
            </div>
            <div className="flex-1 min-w-0">
              <span className="text-sm text-content-primary block">{f.title}</span>
              {expandedFinding === f.id && (
                <motion.div
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: 'auto', opacity: 1 }}
                  className="mt-1.5 space-y-1"
                >
                  <p className="text-xs text-content-tertiary">{f.detail}</p>
                  {f.repoUrl && (
                    <a
                      href={f.repoUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-2xs text-accent hover:text-accent-muted"
                      onClick={(e) => e.stopPropagation()}
                    >
                      View on GitHub &rarr;
                    </a>
                  )}
                </motion.div>
              )}
            </div>
            <ChevronDown className={`h-3.5 w-3.5 text-content-tertiary shrink-0 mt-0.5 transition-transform ${expandedFinding === f.id ? 'rotate-180' : ''}`} />
          </motion.button>
        ))}
      </AnimatePresence>
      </div>
    </div>
  );
}


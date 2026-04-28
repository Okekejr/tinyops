'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { Check, AlertTriangle, AlertCircle, ChevronDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { apiClient } from '@/lib/api-client';
import type { OrgScanResult, OrgScanFinding } from '@tinyops/shared';
import { RepoConstellation, type RepoNode } from './repo-constellation';

interface OrgScanRevealProps {
  onComplete: (result: OrgScanResult) => void;
  onCancel: () => void;
}

const STATUS_MESSAGES = [
  'Connecting to GitHub...',
  'Reading branch protection rules...',
  'Scanning for CODEOWNERS...',
  'Analyzing patterns...',
  'Generating recommendations...',
];

const POLL_INTERVALS = {
  initial: 1000,
  standard: 3000,
  slow: 5000,
};

function getPollInterval(elapsedMs: number) {
  if (elapsedMs < 5000) return POLL_INTERVALS.initial;
  if (elapsedMs < 30000) return POLL_INTERVALS.standard;
  return POLL_INTERVALS.slow;
}

export function OrgScanReveal({ onComplete, onCancel }: OrgScanRevealProps) {
  const [progress, setProgress] = useState(0);
  const [statusIdx, setStatusIdx] = useState(0);
  const [visibleFindings, setVisibleFindings] = useState<OrgScanFinding[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [errorAction, setErrorAction] = useState<'back' | 'reconnect'>('back');
  const [scanResult, setScanResult] = useState<OrgScanResult | null>(null);
  const [slow, setSlow] = useState(false);
  const [expandedFinding, setExpandedFinding] = useState<string | null>(null);
  const [scanProgress, setScanProgress] = useState<{ total: number; scanned: number; currentRepo: string } | null>(null);
  const [constellationNodes, setConstellationNodes] = useState<RepoNode[]>([]);
  const abortRef = useRef<AbortController | null>(null);
  const completeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const shouldReduceMotion = useReducedMotion();
  const scanStarted = useRef(false);
  const scanStartTime = useRef(Date.now());

  useEffect(() => {
    if (scanResult || error) return;

    let timer: ReturnType<typeof setTimeout>;
    let cancelled = false;
    const poll = async () => {
      try {
        const prog = await apiClient.getScanProgress();
        if (cancelled) return;
        if (prog) {
          setScanProgress(prog);
          if (prog.total > 0) {
            setProgress(Math.min(95, (prog.scanned / prog.total) * 100));
          }
          const nodes: RepoNode[] = [];
          for (let i = 0; i < Math.min(prog.total, 20); i++) {
            const status: RepoNode['status'] =
              i < prog.scanned ? 'partial' :
              i === prog.scanned ? 'scanning' : 'queued';
            nodes.push({ id: `r-${i}`, name: prog.currentRepo || `repo-${i}`, status });
          }
          setConstellationNodes(nodes);
        }
      } catch { /* non-critical */ }
      if (!cancelled) {
        const elapsed = Date.now() - scanStartTime.current;
        timer = setTimeout(poll, getPollInterval(elapsed));
      }
    };

    timer = setTimeout(poll, POLL_INTERVALS.initial);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [scanResult, error]);

  useEffect(() => {
    const handler = () => {
      if (document.visibilityState === 'visible' && !scanResult) {
        apiClient.getScanProgress().then(p => { if (p) setScanProgress(p); }).catch(() => {});
      }
    };
    document.addEventListener('visibilitychange', handler);
    return () => document.removeEventListener('visibilitychange', handler);
  }, [scanResult]);

  const runScan = useCallback(async () => {
    const abortController = new AbortController();
    abortRef.current = abortController;
    scanStartTime.current = Date.now();

    const slowTimer = setTimeout(() => setSlow(true), 8000);
    const statusTimer = setInterval(() => setStatusIdx((i) => Math.min(i + 1, STATUS_MESSAGES.length - 1)), 2000);

    try {
      const result = await apiClient.scanOrg(abortController.signal);

      clearInterval(statusTimer);
      clearTimeout(slowTimer);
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
        onComplete(result);
        return;
      }

      const staggerDelay = shouldReduceMotion ? 0 : 400;
      for (let i = 0; i < result.findings.length; i++) {
        if (abortController.signal.aborted) return;
        await new Promise((r) => setTimeout(r, staggerDelay));
        if (abortController.signal.aborted) return;
        setVisibleFindings((prev) => [...prev, result.findings[i]]);
      }

      if (!abortController.signal.aborted) {
        completeTimerRef.current = setTimeout(() => {
          if (!abortController.signal.aborted) onComplete(result);
        }, 1000);
      }
    } catch (e: unknown) {
      clearInterval(statusTimer);
      clearTimeout(slowTimer);
      setProgress(100);

      if ((e as Error).name === 'AbortError') return;

      const msg = (e as Error).message ?? 'Scan failed';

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

      setConstellationNodes(prev => prev.map(n =>
        n.status === 'scanning' || n.status === 'queued'
          ? { ...n, status: 'queued' as const }
          : n
      ));
    }
  }, [onComplete, shouldReduceMotion]);

  useEffect(() => {
    if (scanStarted.current) return;
    scanStarted.current = true;
    runScan();
    return () => {
      abortRef.current?.abort();
      if (completeTimerRef.current) clearTimeout(completeTimerRef.current);
    };
  }, [runScan]);

  const contextualMessages = scanProgress?.currentRepo
    ? [
        `Found ${scanProgress.total} repos, checking branch protection...`,
        `Scanning ${scanProgress.currentRepo}...`,
        `Reading CODEOWNERS in ${scanProgress.currentRepo}...`,
        'Analyzing patterns across your repos...',
        'Generating recommendations...',
      ]
    : STATUS_MESSAGES;

  const CONCURRENT_SCANS = 5;
  const AVG_SECONDS_PER_REPO = 1.2;
  const elapsed = Math.floor((Date.now() - scanStartTime.current) / 1000);
  const estimatedTotal = scanProgress ? Math.ceil((scanProgress.total / CONCURRENT_SCANS) * AVG_SECONDS_PER_REPO) : 0;
  const remaining = Math.max(0, estimatedTotal - elapsed);

  if (error) {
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

  return (
    <div className="space-y-5">
      {!scanResult && (
        <div className="space-y-4">
          {constellationNodes.length > 0 && (
            <RepoConstellation nodes={constellationNodes} />
          )}

          <div className="space-y-2">
            <div className="text-sm font-medium text-content-primary">
              {scanProgress
                ? `Scanning ${scanProgress.scanned} of ${scanProgress.total} repositories...`
                : 'Scanning your repositories...'}
            </div>
            <div className="h-1 rounded-full bg-surface-tertiary overflow-hidden" role="progressbar" aria-valuenow={Math.round(progress)} aria-valuemin={0} aria-valuemax={100} aria-label="Scan progress">
              <motion.div
                className="h-full bg-accent rounded-full"
                animate={{ width: `${progress}%` }}
                transition={{ duration: 0.3, ease: 'linear' }}
              />
            </div>
            <p className="text-xs text-content-tertiary">
              {slow && progress < 100
                ? (progress > 80
                  ? 'Almost there — checking the last few repos...'
                  : 'Scanning a larger account — this might take a moment...')
                : contextualMessages[statusIdx]}
            </p>
            {scanProgress && remaining > 0 && progress < 80 && (
              <p className="text-2xs text-content-tertiary">~{remaining}s remaining</p>
            )}
            <p className="text-2xs text-content-tertiary mt-2">
              We&apos;ll check branch protection rules, required reviews, CI status checks, and CODEOWNERS files — all read-only.
            </p>
            <div className="mt-3">
              <Button variant="ghost" size="sm" onClick={() => { abortRef.current?.abort(); onCancel(); }}>
                Cancel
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

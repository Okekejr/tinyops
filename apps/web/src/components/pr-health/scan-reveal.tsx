'use client';

import { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { Check, AlertTriangle, ShieldCheck, AlertCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { usePrScanPolling } from '@/hooks/use-pr-scan-polling';
import type { ScanResult, Finding } from '@tinyops/shared';

interface ScanRevealProps {
  repo: string;
  onComplete: (result: ScanResult) => void;
}

function getPhaseMessage(phase: string | null, progress: { scanned: number; total: number; currentPr?: { number: number; title: string } } | null): string {
  if (!phase) return 'Starting scan...';
  switch (phase) {
    case 'connecting': return 'Connecting to GitHub...';
    case 'fetching_prs': return 'Fetching open PRs...';
    case 'analyzing':
      if (progress?.currentPr) {
        const title = progress.currentPr.title.length > 30
          ? progress.currentPr.title.slice(0, 30) + '...'
          : progress.currentPr.title;
        return `Checking PR #${progress.currentPr.number} "${title}"...`;
      }
      if (progress && progress.total > 0) {
        return `Scanned ${progress.scanned} of ${progress.total} PRs`;
      }
      return 'Analyzing pull requests...';
    case 'complete': return 'Scan complete';
    default: return 'Scanning...';
  }
}

export function ScanReveal({ repo, onComplete }: ScanRevealProps) {
  const [visibleFindings, setVisibleFindings] = useState<Finding[]>([]);
  const [scanResult, setScanResult] = useState<ScanResult | null>(null);
  const [rampProgress, setRampProgress] = useState(0);
  const shouldReduceMotion = useReducedMotion();
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;

  const polling = usePrScanPolling({
    onComplete: (result) => {
      setScanResult(result);

      if (result.empty) {
        setTimeout(() => onCompleteRef.current(result), 1500);
        return;
      }

      const staggerDelay = shouldReduceMotion ? 0 : 400;
      const reveal = async () => {
        for (let i = 0; i < result.findings.length; i++) {
          await new Promise((r) => setTimeout(r, staggerDelay));
          setVisibleFindings((prev) => [...prev, result.findings[i]]);
        }
        setTimeout(() => onCompleteRef.current(result), 1000);
      };
      reveal();
    },
  });

  useEffect(() => {
    polling.start(repo);
    return () => polling.cancel();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Slow ramp for pre-analysis phases
  useEffect(() => {
    if (!polling.running) return;
    const timer = setInterval(() => {
      setRampProgress((p) => Math.min(p + 1.5, 20));
    }, 1000);
    return () => clearInterval(timer);
  }, [polling.running]);

  const progressPct = (() => {
    if (!polling.phase) return rampProgress;
    if (polling.phase === 'complete') return 100;
    if (polling.phase === 'analyzing' && polling.progress) {
      const { scanned, total } = polling.progress;
      const real = total > 0 ? 20 + (scanned / total) * 70 : 20;
      return Math.max(rampProgress, real);
    }
    if (polling.phase === 'fetching_prs') return Math.max(rampProgress, 10);
    return rampProgress;
  })();

  const statusMessage = getPhaseMessage(polling.phase, polling.progress);

  if (polling.error) {
    return (
      <div className="text-center py-12">
        <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-danger/10 mx-auto mb-4">
          <AlertCircle className="h-6 w-6 text-danger" />
        </div>
        <p className="text-sm text-danger mb-2" role="alert">
          {polling.error}
        </p>
        {polling.partial && polling.partialReason && (
          <p className="text-xs text-warning mb-2">{polling.partialReason}</p>
        )}
        <div className="flex gap-3 justify-center mt-4">
          <Button variant="secondary" size="sm" onClick={() => polling.start(repo)}>
            Rescan all
          </Button>
        </div>
      </div>
    );
  }

  if (scanResult?.empty) {
    return (
      <div className="text-center py-12">
        <motion.div
          initial={shouldReduceMotion ? false : { scale: 0 }}
          animate={{ scale: 1 }}
          transition={{ type: 'spring', stiffness: 300, damping: 22 }}
          className="flex h-14 w-14 items-center justify-center rounded-2xl bg-success/10 mx-auto mb-4"
        >
          <ShieldCheck className="h-6 w-6 text-success" />
        </motion.div>
        <h3 className="text-lg font-semibold text-content-primary mb-1">No open PRs</h3>
        <p className="text-sm text-content-tertiary">
          This repo has no open PRs right now. PR Health will monitor new PRs as they open.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {!scanResult && (
        <div className="space-y-2">
          <div className="text-sm font-medium text-content-primary">Scanning {repo}</div>
          <div
            className="h-1 rounded-full bg-surface-tertiary overflow-hidden"
            role="progressbar"
            aria-valuenow={Math.round(Math.min(progressPct, 90))}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuetext={`${Math.round(Math.min(progressPct, 90))}% — ${statusMessage}`}
          >
            <motion.div
              className="h-full bg-accent rounded-full"
              animate={{ width: `${Math.min(progressPct, 90)}%` }}
              transition={{ duration: 0.5, ease: 'linear' }}
            />
          </div>
          <p className="text-xs text-content-tertiary" aria-live="polite">
            {statusMessage}
          </p>
          {polling.stalled && (
            <p className="text-xs text-content-secondary" aria-live="polite">
              Taking longer than expected...
            </p>
          )}
        </div>
      )}

      {polling.partial && polling.partialReason && scanResult && (
        <div className="rounded-lg border border-warning/30 bg-warning/5 px-4 py-3 text-xs text-warning" role="alert">
          <AlertTriangle className="h-3.5 w-3.5 inline mr-1.5" />
          Scan incomplete — {polling.partialReason}
        </div>
      )}

      <AnimatePresence>
        {visibleFindings.map((f, i) => (
          <motion.div
            key={`${f.prNumber}-${f.rule}`}
            initial={shouldReduceMotion ? false : { opacity: 0, x: -8 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ delay: 0, duration: 0.3 }}
            className="flex items-center gap-3 py-2 px-3 rounded-lg bg-surface-secondary/50"
          >
            {f.severity === 'ok' ? (
              <Check className="h-4 w-4 text-success shrink-0" />
            ) : (
              <AlertTriangle className="h-4 w-4 text-warning shrink-0" />
            )}
            <div className="flex-1 min-w-0">
              <span className="text-sm text-content-primary truncate block">
                PR #{f.prNumber} &ldquo;{f.prTitle}&rdquo;
              </span>
            </div>
            <span className="text-xs text-content-tertiary shrink-0">{f.detail}</span>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}

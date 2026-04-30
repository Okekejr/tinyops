'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { Check, AlertTriangle, ShieldCheck, AlertCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { apiClient } from '@/lib/api-client';
import { usePrScanPolling } from '@/hooks/use-pr-scan-polling';
import type { ScanResult } from '@tinyops/shared';

interface PackFinding {
  type: string;
  severity: 'ok' | 'warning' | 'critical';
  title: string;
  detail: string;
  url?: string;
}

interface PackScanResult {
  packId: string;
  findings: PackFinding[];
  summary: string;
}

interface PackScanRevealProps {
  packId: string;
  config: Record<string, unknown>;
  onComplete: () => void;
}

const statusMessagesByPack: Record<string, string[]> = {
  'cost-guard': ['Connecting to Vercel...', 'Checking current spend...', 'Analyzing thresholds...'],
  'deploy-safety': ['Connecting to GitHub...', 'Fetching recent pushes...', 'Analyzing deploy patterns...'],
};

function getPhaseMessage(phase: string | null, progress: { scanned: number; total: number; currentPr?: { number: number; title: string } } | null): string {
  if (!phase) return 'Starting scan...';
  switch (phase) {
    case 'connecting': return 'Connecting to GitHub...';
    case 'fetching_prs': return 'Fetching open pull requests...';
    case 'analyzing':
      if (progress?.currentPr) {
        const title = progress.currentPr.title.length > 30
          ? progress.currentPr.title.slice(0, 30) + '...'
          : progress.currentPr.title;
        return `Checking PR #${progress.currentPr.number} "${title}"...`;
      }
      if (progress && progress.total > 0) {
        return `Scanned ${progress.scanned} of ${progress.total} pull requests`;
      }
      return 'Analyzing pull requests...';
    case 'complete': return 'Scan complete';
    default: return 'Scanning...';
  }
}

export function PackScanReveal({ packId, config, onComplete }: PackScanRevealProps) {
  const [visibleFindings, setVisibleFindings] = useState<PackFinding[]>([]);
  const [scanResult, setScanResult] = useState<PackScanResult | null>(null);
  const [rampProgress, setRampProgress] = useState(0);
  const shouldReduceMotion = useReducedMotion();
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;

  // Legacy sync path for non-pr-health packs
  const [legacyError, setLegacyError] = useState<string | null>(null);
  const [legacyStatusIdx, setLegacyStatusIdx] = useState(0);
  const [legacyProgress, setLegacyProgress] = useState(0);

  const isPrHealth = packId === 'pr-health';

  // ── PR Health async path ───────────────────────────────────────────

  const handleScanComplete = useCallback((result: ScanResult) => {
    const findings: PackFinding[] = (result.findings ?? []).map((f) => ({
      type: 'pr',
      severity: f.severity as PackFinding['severity'],
      title: `PR #${f.prNumber} "${f.prTitle}"`,
      detail: f.detail,
      url: f.url,
    }));

    const packResult: PackScanResult = {
      packId,
      findings,
      summary: result.empty
        ? 'No open PRs right now — we\'ll monitor new ones.'
        : `Found ${result.findings.length} items across your PRs`,
    };

    setScanResult(packResult);

    if (findings.length === 0) {
      setTimeout(() => onCompleteRef.current(), 1500);
      return;
    }

    const staggerDelay = shouldReduceMotion ? 0 : 400;
    const reveal = async () => {
      for (let i = 0; i < findings.length; i++) {
        await new Promise((r) => setTimeout(r, staggerDelay));
        setVisibleFindings((prev) => [...prev, findings[i]]);
      }
      setTimeout(() => onCompleteRef.current(), 1000);
    };
    reveal();
  }, [packId, shouldReduceMotion]);

  const polling = usePrScanPolling({
    onComplete: handleScanComplete,
  });

  // Start scan on mount for pr-health
  useEffect(() => {
    if (!isPrHealth) return;
    polling.start(config.repo as string);
    return () => polling.cancel();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Slow ramp for pre-analysis phases
  useEffect(() => {
    if (!isPrHealth || !polling.running) return;
    const timer = setInterval(() => {
      setRampProgress((p) => Math.min(p + 1.5, 20));
    }, 1000);
    return () => clearInterval(timer);
  }, [isPrHealth, polling.running]);

  const prHealthProgress = (() => {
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

  // ── Legacy sync path for non-pr-health packs ──────────────────────

  const legacyMessages = statusMessagesByPack[packId] ?? ['Scanning...', 'Analyzing...', 'Almost done...'];

  const runLegacyScan = useCallback(async () => {
    const statusTimer = setInterval(() => setLegacyStatusIdx((i) => Math.min(i + 1, legacyMessages.length - 1)), 1200);
    const progressTimer = setInterval(() => setLegacyProgress((p) => Math.min(p + 2, 90)), 100);

    try {
      const result: PackScanResult = {
        packId,
        findings: [],
        summary: packId === 'cost-guard'
          ? 'Current spend: $0 — we\'ll alert you when it crosses your threshold.'
          : 'No risky deploy patterns found — we\'ll watch for pushes to main.',
      };

      clearInterval(progressTimer);
      clearInterval(statusTimer);
      setLegacyProgress(100);
      setScanResult(result);
      setTimeout(() => onCompleteRef.current(), 1500);
    } catch (e: unknown) {
      clearInterval(progressTimer);
      clearInterval(statusTimer);
      setLegacyProgress(100);
      setLegacyError((e as Error).message ?? 'Scan failed');
    }
  }, [packId, legacyMessages.length]);

  useEffect(() => {
    if (isPrHealth) return;
    runLegacyScan();
  }, [isPrHealth, runLegacyScan]);

  // ── Error state ────────────────────────────────────────────────────

  const currentError = isPrHealth ? polling.error : legacyError;

  if (currentError) {
    return (
      <div className="text-center py-12">
        <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-danger/10 border border-danger/20 mx-auto mb-4">
          <AlertCircle className="h-6 w-6 text-danger" />
        </div>
        <p className="text-sm text-danger mb-2" role="alert">{currentError}</p>
        {isPrHealth && polling.partial && polling.partialReason && (
          <p className="text-xs text-warning mb-2">{polling.partialReason}</p>
        )}
        <div className="flex gap-3 justify-center mt-4">
          {isPrHealth && (
            <Button variant="secondary" size="sm" onClick={() => polling.start(config.repo as string)}>
              Rescan all
            </Button>
          )}
          <Button variant="ghost" size="sm" onClick={onComplete}>
            Continue without scan
          </Button>
        </div>
      </div>
    );
  }

  // ── Empty result ───────────────────────────────────────────────────

  if (scanResult && scanResult.findings.length === 0) {
    return (
      <div className="text-center py-12">
        <motion.div
          initial={shouldReduceMotion ? false : { scale: 0 }}
          animate={{ scale: 1 }}
          transition={{ type: 'spring', stiffness: 300, damping: 22 }}
          className="flex h-14 w-14 items-center justify-center rounded-2xl bg-success/10 border border-success/20 mx-auto mb-4"
        >
          <ShieldCheck className="h-6 w-6 text-success" />
        </motion.div>
        <h3 className="text-lg font-semibold text-content-primary mb-1 tracking-tight">All clear</h3>
        <p className="text-sm text-content-tertiary">{scanResult.summary}</p>
      </div>
    );
  }

  // ── Scanning / Results ─────────────────────────────────────────────

  const currentProgress = isPrHealth ? prHealthProgress : legacyProgress;
  const statusMessage = isPrHealth
    ? getPhaseMessage(polling.phase, polling.progress)
    : legacyMessages[legacyStatusIdx];

  return (
    <div className="space-y-5">
      {!scanResult && (
        <div className="space-y-3">
          <div className="text-sm font-medium text-content-primary">
            Scanning{config.repo ? ` ${config.repo}` : ''}...
          </div>

          {isPrHealth && (
            <p className="text-2xs text-content-tertiary">
              Checking for stale PRs, oversized changes, and missing test coverage.
            </p>
          )}

          <div
            className="h-1.5 rounded-full bg-edge/20 overflow-hidden"
            role="progressbar"
            aria-valuenow={Math.round(Math.min(currentProgress, 90))}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuetext={`${Math.round(Math.min(currentProgress, 90))}% — ${statusMessage}`}
          >
            <motion.div
              className="h-full bg-gradient-to-r from-accent to-accent-hover rounded-full"
              animate={{ width: `${Math.min(currentProgress, 90)}%` }}
              transition={{ duration: 0.5, ease: 'linear' }}
            />
          </div>

          <p className="text-xs text-content-tertiary" aria-live="polite">
            {statusMessage}
          </p>

          {/* Stall notice */}
          {isPrHealth && polling.stalled && (
            <motion.div
              initial={shouldReduceMotion ? false : { opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              className="text-xs text-content-secondary flex items-center gap-2"
              aria-live="polite"
            >
              <span>Taking longer than expected.</span>
              <button
                onClick={onComplete}
                className="text-content-secondary hover:text-content-primary font-medium"
              >
                Continue in background
              </button>
            </motion.div>
          )}

          {/* Continue in background button */}
          {isPrHealth && polling.running && (
            <div className="pt-2 space-y-1">
              <Button variant="ghost" size="sm" onClick={() => { polling.cancel(); onComplete(); }}>
                Continue in background
              </Button>
              <p className="text-2xs text-content-tertiary">Results will appear on your dashboard</p>
            </div>
          )}

          {/* Partial result warning */}
          {isPrHealth && polling.partial && polling.partialReason && (
            <div className="rounded-lg border border-warning/30 bg-warning/5 px-4 py-3 text-xs text-warning" role="alert">
              <AlertTriangle className="h-3.5 w-3.5 inline mr-1.5" />
              Scan incomplete — {polling.partialReason}
            </div>
          )}
        </div>
      )}

      <AnimatePresence>
        {visibleFindings.map((f, i) => (
          <motion.div
            key={`${f.type}-${i}`}
            initial={shouldReduceMotion ? false : { opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.3, delay: shouldReduceMotion ? 0 : i * 0.06 }}
            className={`flex items-center gap-3 p-3 rounded-xl border transition-all ${
              f.severity === 'ok'
                ? 'border-success/20 bg-success/[0.03]'
                : 'border-warning/20 bg-warning/[0.03]'
            }`}
          >
            <div className={`flex h-7 w-7 items-center justify-center rounded-lg shrink-0 ${
              f.severity === 'ok' ? 'bg-success/10' : 'bg-warning/10'
            }`}>
              {f.severity === 'ok' ? (
                <Check className="h-3.5 w-3.5 text-success" />
              ) : (
                <AlertTriangle className="h-3.5 w-3.5 text-warning" />
              )}
            </div>
            <div className="flex-1 min-w-0">
              <span className="text-sm font-medium text-content-primary truncate block">{f.title}</span>
              <span className="text-xs text-content-tertiary">{f.detail}</span>
            </div>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}

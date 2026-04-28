'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { Check, AlertTriangle, AlertCircle, ShieldCheck, ChevronDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { apiClient } from '@/lib/api-client';
import type { OrgScanResult, OrgScanFinding } from '@tinyops/shared';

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

export function OrgScanReveal({ onComplete, onCancel }: OrgScanRevealProps) {
  const [progress, setProgress] = useState(0);
  const [statusIdx, setStatusIdx] = useState(0);
  const [visibleFindings, setVisibleFindings] = useState<OrgScanFinding[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [errorAction, setErrorAction] = useState<'back' | 'reconnect'>('back');
  const [scanResult, setScanResult] = useState<OrgScanResult | null>(null);
  const [slow, setSlow] = useState(false);
  const [expandedFinding, setExpandedFinding] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const shouldReduceMotion = useReducedMotion();
  const scanStarted = useRef(false);

  const runScan = useCallback(async () => {
    const abortController = new AbortController();
    abortRef.current = abortController;

    const slowTimer = setTimeout(() => setSlow(true), 8000);
    const statusTimer = setInterval(() => setStatusIdx((i) => Math.min(i + 1, STATUS_MESSAGES.length - 1)), 2000);
    const progressTimer = setInterval(() => setProgress((p) => Math.min(p + 0.5, 85)), 200);

    try {
      const result = await apiClient.scanOrg(abortController.signal);

      clearInterval(progressTimer);
      clearInterval(statusTimer);
      clearTimeout(slowTimer);
      setProgress(100);
      setScanResult(result);

      if (result.findings.length === 0) {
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
        setTimeout(() => {
          if (!abortController.signal.aborted) onComplete(result);
        }, 1000);
      }
    } catch (e: unknown) {
      clearInterval(progressTimer);
      clearInterval(statusTimer);
      clearTimeout(slowTimer);
      setProgress(100);

      if ((e as Error).name === 'AbortError') return;

      const msg = (e as Error).message ?? 'Scan failed';
      if (msg.includes('token expired') || msg.includes('401') || msg.includes('403')) {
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
    }
  }, [onComplete, shouldReduceMotion]);

  useEffect(() => {
    if (scanStarted.current) return;
    scanStarted.current = true;
    runScan();
    return () => { abortRef.current?.abort(); };
  }, [runScan]);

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

  if (scanResult && scanResult.findings.length === 0) {
    return (
      <div className="text-center py-12">
        <motion.div
          initial={{ scale: 0 }}
          animate={{ scale: 1 }}
          transition={shouldReduceMotion ? { duration: 0 } : { type: 'spring', stiffness: 400, damping: 20 }}
          className="flex h-14 w-14 items-center justify-center rounded-2xl bg-success/10 mx-auto mb-4"
        >
          <ShieldCheck className="h-6 w-6 text-success" />
        </motion.div>
        <h3 className="text-lg font-semibold text-content-primary mb-1">Looking good</h3>
        <p className="text-sm text-content-tertiary mb-6 max-w-sm mx-auto">
          Your repos already follow best practices. You can still add custom policies for extra coverage.
        </p>
        <div className="flex gap-3 justify-center">
          <Button size="sm" onClick={() => onComplete(scanResult)}>Go to Dashboard</Button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {!scanResult && (
        <div className="space-y-2">
          <div className="text-sm font-medium text-content-primary">
            Scanning your repositories...
          </div>
          <div className="h-1 rounded-full bg-surface-tertiary overflow-hidden">
            <motion.div
              className="h-full bg-accent rounded-full"
              animate={{ width: `${progress}%` }}
              transition={{ duration: 0.3, ease: 'linear' }}
            />
          </div>
          <p className="text-xs text-content-tertiary">
            {slow && progress < 100
              ? 'Scanning a larger account — this might take a moment...'
              : STATUS_MESSAGES[statusIdx]}
          </p>
          <p className="text-2xs text-content-tertiary mt-2">
            We&apos;ll read branch protection settings and check for CODEOWNERS files. We don&apos;t modify anything.
          </p>
          <div className="mt-3">
            <Button variant="ghost" size="sm" onClick={() => { abortRef.current?.abort(); onCancel(); }}>
              Cancel
            </Button>
          </div>
        </div>
      )}

      {scanResult && (
        <>
          {scanResult.partial && scanResult.partialReason && (
            <div className="rounded-lg border border-warning/30 bg-warning/5 px-4 py-3 text-xs text-warning">
              <AlertTriangle className="h-3.5 w-3.5 inline mr-1.5" />
              Scan incomplete — {scanResult.partialReason}
            </div>
          )}

          <div className="grid grid-cols-3 gap-2">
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

      <AnimatePresence>
        {visibleFindings.map((f) => (
          <motion.button
            key={f.id}
            initial={shouldReduceMotion ? undefined : { opacity: 0, x: -8 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 0.3 }}
            className="flex items-start gap-3 py-2.5 px-3 rounded-lg bg-surface-secondary/50 w-full text-left"
            onClick={() => setExpandedFinding(expandedFinding === f.id ? null : f.id)}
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
  );
}

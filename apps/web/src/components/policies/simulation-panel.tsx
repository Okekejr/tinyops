'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { X, Check, AlertCircle, AlertTriangle, Clock, Play } from 'lucide-react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Progress } from '@/components/ui/progress';
import { timing, staggerContainer, staggerItem } from '@/components/ui/motion';
import { cn } from '@/lib/utils';
import { InfoTooltip } from '@/components/ui/info-tooltip';
import type { DryRunResult, ConditionEvalResult, EnforcementLevel } from '@tinyops/shared';

interface SimulationPanelProps {
  open: boolean;
  onClose: () => void;
  policyId: string;
  policyName: string;
  enforcementLevel: EnforcementLevel;
  errorBehavior?: string;
  repos: string[];
  results: DryRunResult | null;
  isRunning: boolean;
  onRerun: () => void;
  onEditConditions: () => void;
  prState?: 'open' | 'merged';
  onPrStateChange?: (state: 'open' | 'merged') => void;
}

const STATUS_MESSAGES = ['Fetching recent PRs...', 'Evaluating conditions...', 'Compiling results...'];

function getRelativeMinutes(ts: number): string {
  const mins = Math.floor((Date.now() - ts) / 60_000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  return `${hours}h ago`;
}

export function ConditionBreakdown({ conditions }: { conditions?: ConditionEvalResult[] }) {
  if (!conditions) return null;
  const failed = conditions.filter((c) => !c.passed);
  if (failed.length === 0) return null;

  return (
    <div className="mt-2 space-y-1 rounded-lg bg-surface-secondary/30 px-3 py-2">
      {failed.map((c, i) => (
        <div key={`${c.condition.provider}:${c.condition.check}:${i}`} className="flex items-start gap-2 text-2xs">
          <X className="h-3 w-3 text-danger shrink-0 mt-0.5" />
          <span className="text-content-secondary shrink-0">{c.condition.check}:</span>
          <span className="font-mono text-content-primary">{String(c.actualValue ?? 'N/A')}</span>
          <span className="text-content-tertiary">{c.message}</span>
        </div>
      ))}
    </div>
  );
}

function SummaryCard({
  results,
  enforcementLevel,
  showGlow,
}: {
  results: DryRunResult;
  enforcementLevel: EnforcementLevel;
  showGlow: boolean;
}) {
  const { passed, failed, total, wouldHaveBlocked } = results.summary;
  const allPass = failed === 0 && total > 0;
  const allFail = passed === 0 && total > 0;
  const reducedMotion = useReducedMotion();

  const enforcementMessage = (() => {
    if (failed === 0) return null;
    switch (enforcementLevel) {
      case 'advisory':
        return `If this were Require, ${wouldHaveBlocked} PR${wouldHaveBlocked === 1 ? '' : 's'} would have been blocked`;
      case 'warn':
        return `${failed} PR${failed === 1 ? '' : 's'} would show a warning`;
      case 'block':
        return `${failed} PR${failed === 1 ? '' : 's'} would be blocked at merge`;
    }
  })();

  return (
    <div
      className={cn(
        'rounded-xl border p-4 transition-shadow duration-400',
        allPass && 'bg-success/5 border-success/20',
        allFail && 'bg-danger/5 border-danger/20',
        !allPass && !allFail && 'border-edge',
        showGlow && !reducedMotion && 'glow-accent',
      )}
    >
      {/* Segmented bar */}
      <div className="h-2 w-full rounded-full overflow-hidden flex bg-surface-secondary mb-3">
        {total > 0 && (
          <>
            <motion.div
              className="h-full bg-success"
              initial={reducedMotion ? { width: `${(passed / total) * 100}%` } : { width: 0 }}
              animate={{ width: `${(passed / total) * 100}%` }}
              transition={reducedMotion ? { duration: 0 } : { duration: 0.4, ease: 'easeOut' }}
            />
            <motion.div
              className="h-full bg-danger"
              initial={reducedMotion ? { width: `${(failed / total) * 100}%` } : { width: 0 }}
              animate={{ width: `${(failed / total) * 100}%` }}
              transition={reducedMotion ? { duration: 0 } : { duration: 0.4, ease: 'easeOut', delay: 0.1 }}
            />
          </>
        )}
      </div>

      {allPass ? (
        <>
          <p className="text-xs text-content-primary">All {total} PRs would pass this policy</p>
          {total >= 5 && (
            <p className="text-2xs text-content-tertiary mt-1">
              Tip: run against recently merged PRs to validate with a broader sample.
            </p>
          )}
        </>
      ) : allFail ? (
        <p className="text-xs text-content-primary">Every recent PR would violate this policy. Review your conditions.</p>
      ) : (
        <p className="text-xs text-content-primary">{passed} passed, {failed} failed</p>
      )}

      {enforcementMessage && (
        <p className="text-2xs text-content-tertiary mt-1">{enforcementMessage}</p>
      )}

      {results.timeout && (
        <p className="text-2xs text-warning mt-2">Simulation timed out — some repos may have many PRs. Showing partial results.</p>
      )}

      {results.results.some(r => r.dataConfidence && r.dataConfidence.available < r.dataConfidence.total) && (
        <p className="text-2xs text-content-tertiary mt-1 flex items-center gap-1">
          <AlertTriangle className="h-3 w-3" aria-hidden="true" />
          Some condition data was unavailable. Expand failing rows for details.
        </p>
      )}
    </div>
  );
}

function ResultRow({
  result,
  defaultExpanded,
  enforcementLevel,
}: {
  result: DryRunResult['results'][number];
  defaultExpanded: boolean;
  enforcementLevel: EnforcementLevel;
}) {
  const [expanded, setExpanded] = useState(defaultExpanded);

  return (
    <motion.div variants={staggerItem.variants}>
      <button
        type="button"
        onClick={() => setExpanded(!expanded)}
        className={cn(
          'w-full text-left rounded-lg border px-4 py-3 transition-colors',
          result.passed ? 'border-edge hover:bg-surface-secondary/30' : 'border-danger/30 bg-danger/[0.02] hover:bg-danger/[0.04]',
        )}
      >
        <div className="flex items-center gap-3">
          {result.passed
            ? <Check className="h-3.5 w-3.5 text-success shrink-0" />
            : <X className="h-3.5 w-3.5 text-danger shrink-0" />}
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-xs font-medium text-content-primary">{result.repo}</span>
              <span className="text-2xs text-content-tertiary">#{result.prNumber}</span>
              <span className="ml-auto shrink-0">
                {!result.passed && enforcementLevel === 'block' && (
                  <span className="text-2xs font-medium text-danger bg-danger/10 rounded-full px-1.5 py-0.5">
                    would block merge
                  </span>
                )}
                {result.wouldHaveBlocked && (
                  <span className="text-2xs font-medium text-warning bg-warning/10 rounded-full px-1.5 py-0.5">
                    would block
                  </span>
                )}
              </span>
            </div>
            <p className="text-2xs text-content-tertiary truncate mt-0.5">{result.prTitle}</p>
          </div>
        </div>
        {expanded && !result.passed && (
          <>
            {result.dataConfidence && result.dataConfidence.available < result.dataConfidence.total && (
              <div className="flex items-center gap-1 text-2xs text-warning/80 mt-2 mb-1">
                <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span>
                  {result.dataConfidence.available}/{result.dataConfidence.total} checks had data available
                </span>
                <InfoTooltip text={`Unavailable: ${result.dataConfidence.failed.map(f => f.key).join(', ')}`} />
              </div>
            )}
            <ConditionBreakdown conditions={result.conditionResults} />
          </>
        )}
      </button>
    </motion.div>
  );
}

export function SimulationPanel({
  open,
  onClose,
  enforcementLevel,
  errorBehavior,
  repos,
  results,
  isRunning,
  onRerun,
  onEditConditions,
  prState = 'open',
  onPrStateChange,
}: SimulationPanelProps) {
  const reducedMotion = useReducedMotion();
  const panelRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<Element | null>(null);
  const [msgIdx, setMsgIdx] = useState(0);
  const [showGlow, setShowGlow] = useState(false);
  const [simulatedAt, setSimulatedAt] = useState<number | null>(null);
  const [showAllPassing, setShowAllPassing] = useState(false);
  const [hasError, setHasError] = useState(false);
  const [, setTick] = useState(0);

  // Re-evaluate stale status every 60s while panel is open with results
  useEffect(() => {
    if (!open || simulatedAt === null) return;
    const timer = setInterval(() => setTick((t) => t + 1), 60_000);
    return () => clearInterval(timer);
  }, [open, simulatedAt]);

  // Track when results arrive
  useEffect(() => {
    if (results) {
      setSimulatedAt(Date.now());
      setHasError(false);
      if (!reducedMotion) {
        setShowGlow(true);
        const t = setTimeout(() => setShowGlow(false), 600);
        return () => clearTimeout(t);
      }
    }
  }, [results, reducedMotion]);

  // Mark error when running stops with no results
  useEffect(() => {
    if (!isRunning && !results && open) {
      setHasError(true);
    }
  }, [isRunning, results, open]);

  // Reset error on new run
  useEffect(() => {
    if (isRunning) setHasError(false);
  }, [isRunning]);

  // Rotating status messages
  useEffect(() => {
    if (!isRunning || reducedMotion) return;
    const timer = setInterval(() => setMsgIdx((i) => (i + 1) % STATUS_MESSAGES.length), 2000);
    return () => clearInterval(timer);
  }, [isRunning, reducedMotion]);

  useEffect(() => {
    if (isRunning) setMsgIdx(0);
  }, [isRunning]);

  // Store trigger for focus return
  useEffect(() => {
    if (open) {
      triggerRef.current = document.activeElement;
    }
  }, [open]);

  // Body scroll lock
  useEffect(() => {
    if (!open) return;
    const scrollY = window.scrollY;
    const scrollbarWidth = window.innerWidth - document.documentElement.clientWidth;
    document.body.style.position = 'fixed';
    document.body.style.top = `-${scrollY}px`;
    document.body.style.width = '100%';
    document.body.style.paddingRight = `${scrollbarWidth}px`;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.position = '';
      document.body.style.top = '';
      document.body.style.width = '';
      document.body.style.paddingRight = '';
      document.body.style.overflow = '';
      window.scrollTo(0, scrollY);
    };
  }, [open]);

  // Escape key
  useEffect(() => {
    if (!open) return;
    const handler = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [open, onClose]);

  // Focus trap
  useEffect(() => {
    if (!open || !panelRef.current) return;
    const focusable = panelRef.current.querySelectorAll<HTMLElement>(
      'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
    );
    if (focusable.length > 0) focusable[0].focus();

    const handleTab = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Tab' || !panelRef.current) return;
      const nodes = panelRef.current.querySelectorAll<HTMLElement>(
        'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
      );
      if (nodes.length === 0) return;
      const first = nodes[0];
      const last = nodes[nodes.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', handleTab);
    return () => document.removeEventListener('keydown', handleTab);
  }, [open]);

  const handleClose = useCallback(() => {
    onClose();
    requestAnimationFrame(() => {
      if (triggerRef.current instanceof HTMLElement) {
        triggerRef.current.focus();
      }
    });
  }, [onClose]);

  const failingResults = results?.results.filter((r) => !r.passed) ?? [];
  const passingResults = results?.results.filter((r) => r.passed) ?? [];
  const allPass = results ? results.summary.failed === 0 && results.summary.total > 0 : false;
  const showPassingInline = passingResults.length <= 3 || allPass;
  const visiblePassing = showAllPassing || showPassingInline
    ? passingResults
    : passingResults.slice(0, 2);
  const hiddenPassingCount = showPassingInline ? 0 : passingResults.length - visiblePassing.length;

  const isStale = simulatedAt !== null && Date.now() - simulatedAt > 15 * 60_000;

  return (
    <AnimatePresence>
      {open && (
        <>
          {/* Backdrop */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={reducedMotion ? { duration: 0 } : timing.enter}
            className="fixed inset-0 bg-bg-overlay/30 z-[var(--z-dialog-backdrop)]"
            onClick={handleClose}
            aria-hidden="true"
          />

          {/* Panel */}
          <motion.div
            ref={panelRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="simulation-panel-title"
            initial={reducedMotion ? {} : { x: '100%' }}
            animate={reducedMotion ? {} : { x: 0 }}
            exit={reducedMotion ? {} : { x: '100%' }}
            transition={reducedMotion ? { duration: 0 } : timing.springGentle}
            className={cn(
              'fixed right-0 top-0 bottom-0 w-[420px] z-[var(--z-dialog)]',
              'bg-surface-primary border-l border-edge shadow-xl overflow-y-auto',
              'max-md:w-full max-md:border-l-0 max-md:inset-0',
            )}
          >
            <div className="p-6 space-y-6">
              {/* Header */}
              <div className="flex items-start justify-between">
                <div>
                  <h2 id="simulation-panel-title" className="text-sm font-medium text-content-primary">
                    Policy Simulation
                  </h2>
                  <p className="text-2xs text-content-tertiary mt-0.5">
                    Safe mode — nothing is posted to GitHub
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleClose}
                  aria-label="Close simulation panel"
                  className="rounded-md p-1.5 text-content-tertiary hover:text-content-primary hover:bg-interactive-hover transition-colors max-md:min-h-[44px] max-md:min-w-[44px] max-md:flex max-md:items-center max-md:justify-center"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {/* PR state toggle */}
              {onPrStateChange && (
                <div
                  className="flex items-center gap-1 rounded-lg bg-surface-secondary p-0.5 mb-3"
                  role="radiogroup"
                  aria-label="PR state filter"
                >
                  <button
                    role="radio"
                    aria-checked={prState === 'open'}
                    onClick={() => onPrStateChange('open')}
                    className={cn(
                      'text-2xs px-2 py-1 rounded-md transition-colors',
                      prState === 'open' ? 'bg-surface-primary text-content-primary shadow-sm' : 'text-content-tertiary hover:text-content-secondary',
                    )}
                  >
                    Open PRs
                  </button>
                  <button
                    role="radio"
                    aria-checked={prState === 'merged'}
                    onClick={() => onPrStateChange('merged')}
                    className={cn(
                      'text-2xs px-2 py-1 rounded-md transition-colors',
                      prState === 'merged' ? 'bg-surface-primary text-content-primary shadow-sm' : 'text-content-tertiary hover:text-content-secondary',
                    )}
                  >
                    Recently merged
                  </button>
                </div>
              )}

              {/* Running state */}
              {isRunning && (
                <div className="space-y-3">
                  <p className="text-xs text-content-secondary">
                    {reducedMotion ? STATUS_MESSAGES[0] : STATUS_MESSAGES[msgIdx]}
                  </p>
                  <Progress value={0} indeterminate aria-label="Simulation in progress" />
                </div>
              )}

              {/* Error state */}
              {!isRunning && hasError && !results && (
                <div className="rounded-xl border border-warning/20 bg-warning/[0.03] p-4 space-y-3">
                  <div className="flex items-start gap-3">
                    <AlertCircle className="h-5 w-5 text-warning shrink-0 mt-0.5" />
                    <div>
                      <p className="text-sm font-medium text-content-primary">Simulation failed</p>
                      <p className="text-xs text-content-tertiary mt-1">
                        This usually means your GitHub connection needs attention, or the targeted repos have rate limit issues.
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button variant="secondary" size="sm" onClick={onRerun} className="max-md:min-h-[44px]">
                      Try again
                    </Button>
                    <Link href="/integrations" className="text-xs text-accent hover:text-accent-muted transition-colors">
                      Check integrations
                    </Link>
                  </div>
                </div>
              )}

              {/* Results */}
              {results && (
                <>
                  {/* Stale banner */}
                  {isStale && (
                    <div className="rounded-lg bg-warning/5 border border-warning/20 px-3 py-2 flex items-center justify-between">
                      <p className="text-2xs text-content-secondary">
                        Results from {simulatedAt ? getRelativeMinutes(simulatedAt) : 'earlier'}
                      </p>
                      <button
                        type="button"
                        onClick={onRerun}
                        className="text-2xs text-accent hover:text-accent-muted transition-colors"
                      >
                        Run again
                      </button>
                    </div>
                  )}

                  {/* Summary card */}
                  {results.results.length > 0 && (
                    <SummaryCard results={results} enforcementLevel={enforcementLevel} showGlow={showGlow} />
                  )}

                  {prState === 'merged' && results.results.length > 0 && (
                    <p className="text-2xs text-content-tertiary">
                      Testing against {results.summary.total} recently merged PRs
                    </p>
                  )}

                  {/* Results list */}
                  {results.results.length > 0 ? (
                    <motion.div
                      variants={staggerContainer.variants}
                      initial="initial"
                      animate="animate"
                      className="space-y-2"
                    >
                      {/* Failing first */}
                      {failingResults.length > 0 && (
                        <p className="text-2xs font-medium text-content-tertiary uppercase tracking-wide">
                          Failing ({failingResults.length})
                        </p>
                      )}
                      {failingResults.map((r, i) => (
                        <ResultRow key={`fail-${r.repo}-${r.prNumber}`} result={r} defaultExpanded enforcementLevel={enforcementLevel} />
                      ))}

                      {/* Passing */}
                      {passingResults.length > 0 && (
                        <p className="text-2xs font-medium text-content-tertiary uppercase tracking-wide mt-4">
                          Passing ({passingResults.length})
                        </p>
                      )}
                      {visiblePassing.map((r) => (
                        <ResultRow
                          key={`pass-${r.repo}-${r.prNumber}`}
                          result={r}
                          defaultExpanded={allPass && passingResults.indexOf(r) < 3}
                          enforcementLevel={enforcementLevel}
                        />
                      ))}
                      {hiddenPassingCount > 0 && !showAllPassing && (
                        <motion.div variants={staggerItem.variants}>
                          <button
                            type="button"
                            onClick={() => setShowAllPassing(true)}
                            className="w-full text-center py-2 text-2xs text-accent hover:text-accent-muted transition-colors"
                          >
                            +{hiddenPassingCount} more
                          </button>
                        </motion.div>
                      )}
                    </motion.div>
                  ) : (
                    /* Empty state */
                    <div className="text-center py-8">
                      <Clock className="h-8 w-8 text-content-tertiary mx-auto mb-3" />
                      <p className="text-sm text-content-secondary">No recent PRs to test against</p>
                      <p className="text-xs text-content-tertiary mt-1">
                        {prState === 'merged'
                          ? 'No recently merged PRs found in these repos.'
                          : repos.length > 0
                            ? 'Push a PR to one of these repos, then simulate again.'
                            : 'No open PRs found across your repositories. Push a PR, then simulate again.'}
                      </p>
                      {prState !== 'merged' && onPrStateChange && (
                        <button
                          onClick={() => onPrStateChange('merged')}
                          className="text-xs text-accent hover:text-accent-muted transition-colors mt-2"
                        >
                          Try testing against recently merged PRs instead
                        </button>
                      )}
                      {repos.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 justify-center mt-3">
                          {repos.map((r) => (
                            <Badge key={r} variant="default">{r}</Badge>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Error behavior preview */}
                  {errorBehavior && (
                    <div className="border-t border-edge mt-4 pt-4">
                      <p className="text-xs font-medium text-content-secondary mb-2">What if TinyOps can&apos;t run this check?</p>
                      <div className="flex items-center gap-2 text-2xs text-content-tertiary">
                        <span className={
                          errorBehavior === 'block' ? 'inline-block h-2 w-2 rounded-full bg-danger' :
                          errorBehavior === 'require_manual' ? 'inline-block h-2 w-2 rounded-full bg-warning' :
                          'inline-block h-2 w-2 rounded-full bg-emerald-500'
                        } />
                        <span>
                          {errorBehavior === 'auto_pass' && 'PRs would continue unblocked. Admin gets notified.'}
                          {errorBehavior === 'require_manual' && 'PRs would wait for manual team approval.'}
                          {errorBehavior === 'block' && 'PRs would be blocked until the policy can evaluate.'}
                        </span>
                      </div>
                    </div>
                  )}

                  {/* Footer actions */}
                  {results.results.length > 0 && (
                    <div className="flex items-center gap-2 pt-2 border-t border-edge">
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={onRerun}
                        disabled={isRunning}
                        loading={isRunning}
                        className="max-md:min-h-[44px]"
                      >
                        Run again
                      </Button>
                      {failingResults.length > 0 && (
                        <Button variant="ghost" size="sm" onClick={onEditConditions} className="max-md:min-h-[44px]">
                          Adjust conditions
                        </Button>
                      )}
                      <Button variant="ghost" size="sm" onClick={handleClose} className="max-md:min-h-[44px]">
                        Dismiss
                      </Button>
                    </div>
                  )}
                </>
              )}
            </div>

            {/* Screen reader completion announcement */}
            <div className="sr-only" aria-live="polite">
              {results && !isRunning && `Simulation complete: ${results.summary.passed} of ${results.summary.total} passed`}
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}

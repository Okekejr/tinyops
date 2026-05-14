'use client';

import { useState, useLayoutEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { ChevronDown, RefreshCw } from 'lucide-react';
import type { EnforcementGapWindow } from '@tinyops/shared';
import { staggerItem } from '@/components/ui/motion';
import { AffectedPRRow } from './affected-pr-row';
import { formatDuration } from '@/lib/format-duration';
import { cn } from '@/lib/utils';

interface GapEventCardProps {
  gap: EnforcementGapWindow;
  index: number;
  onRecheck?: (gapId: string) => void;
  recheckLoading?: boolean;
  defaultExpanded?: boolean;
  showGuidance?: boolean;
}

const CAUSE_LABELS: Record<string, string> = {
  circuit_breaker: 'Automatic pause (too many failures)',
  timeout_cluster: 'Checks timed out repeatedly',
  error_cluster: 'Errors during policy checks',
  api_failure: 'GitHub API was unavailable',
  policy_paused_by_system: 'System paused this policy',
};

function getSeverityTint(durationMs: number): string {
  if (durationMs > 4 * 60 * 60 * 1000) return 'bg-status-warning/[0.06]';
  if (durationMs > 30 * 60 * 1000) return 'bg-status-warning/[0.04]';
  return 'bg-status-warning/[0.02]';
}

export function GapEventCard({
  gap,
  index,
  onRecheck,
  recheckLoading,
  defaultExpanded,
  showGuidance,
}: GapEventCardProps) {
  const [expanded, setExpanded] = useState(() => {
    if (defaultExpanded !== undefined) return defaultExpanded;
    return gap.affectedPRs.length <= 3;
  });

  // eslint-disable-next-line react-hooks/exhaustive-deps -- intentionally mount-only: adjusts for mobile viewport after hydration
  useLayoutEffect(() => {
    if (defaultExpanded !== undefined) return;
    if (window.innerWidth < 768 && gap.affectedPRs.length > 3) {
      setExpanded(false);
    }
  }, []);
  const [guidanceDismissed, setGuidanceDismissed] = useState(false);

  const dateStr = new Date(gap.startedAt).toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  return (
    <motion.div
      {...staggerItem}
      id={`gap-${gap.id}`}
      className={cn(
        'rounded-xl border border-edge overflow-hidden',
        'transition-[transform,box-shadow] duration-200 ease-out',
        'hover:-translate-y-px hover:shadow-md',
        getSeverityTint(gap.durationMs),
      )}
    >
      <div className="p-4">
        {/* Header */}
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2">
            <span className="h-2.5 w-2.5 rounded-full bg-status-warning animate-pulse" />
            <span className="text-sm font-semibold text-content-primary">Gap #{index + 1}</span>
            <span className="text-xs px-2 py-0.5 rounded-full bg-status-warning/10 text-status-warning font-medium">
              {formatDuration(gap.durationMs)}
            </span>
          </div>
          <span className="text-xs text-content-tertiary" title={new Date(gap.startedAt).toISOString()}>{dateStr}</span>
        </div>

        {/* Cause block */}
        <div className="rounded-lg bg-status-warning/[0.06] px-4 py-3 mb-3">
          <p className="text-sm text-content-secondary">
            {CAUSE_LABELS[gap.cause] ?? gap.cause}
          </p>
          <p className="text-xs text-content-tertiary mt-1">{gap.causeDetail}</p>
        </div>

        {/* Guidance */}
        {showGuidance && !guidanceDismissed && (
          <div className="rounded-lg border border-edge bg-surface-secondary/50 px-4 py-3 mb-3">
            <p className="text-xs font-medium text-content-secondary mb-2">What should I do?</p>
            <ul className="space-y-1 text-xs text-content-tertiary">
              <li>1. Re-check PRs to verify they pass now</li>
              <li>2. Review the listed PRs manually on GitHub</li>
              <li>3. Export the list and assign to your team</li>
            </ul>
            <button
              onClick={() => setGuidanceDismissed(true)}
              className="mt-2 text-xs text-content-tertiary hover:text-content-primary underline-offset-2 hover:underline"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Actions */}
        <div className="flex items-center justify-between">
          <button
            onClick={() => setExpanded(!expanded)}
            className="flex items-center gap-1 text-xs text-content-secondary hover:text-content-primary"
          >
            <ChevronDown className={cn('h-3.5 w-3.5 transition-transform', expanded && 'rotate-180')} />
            {gap.affectedPRCount} PR{gap.affectedPRCount !== 1 ? 's' : ''} affected
          </button>

          {onRecheck && (
            <button
              onClick={() => onRecheck(gap.id)}
              disabled={recheckLoading}
              className="flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-md border border-edge bg-surface-secondary hover:bg-surface-secondary/80 text-content-secondary hover:text-content-primary disabled:opacity-50 transition-colors"
              title="Re-runs policy checks against these PRs now. Won't block or revert anything — just verifies whether they'd pass today."
            >
              <RefreshCw className={cn('h-3.5 w-3.5', recheckLoading && 'animate-spin')} />
              Re-check all
            </button>
          )}
        </div>
      </div>

      {/* Collapsible PR list */}
      <AnimatePresence initial={false}>
        {expanded && gap.affectedPRs.length > 0 && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.25, ease: [0.4, 0, 0.2, 1] }}
            className="overflow-hidden border-t border-edge"
          >
            <div className="p-3 space-y-0.5">
              {gap.affectedPRs.map((pr) => (
                <AffectedPRRow key={`${pr.repo}-${pr.prNumber}`} pr={pr} />
              ))}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}

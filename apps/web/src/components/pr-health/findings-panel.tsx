'use client';

import { useRef, useEffect } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ShieldCheck, Moon, ChevronDown } from 'lucide-react';
import { AlertCard } from './alert-card';
import { Button } from '@/components/ui/button';
import { BoundedCount } from '@/components/ui/bounded-count';
import { cn } from '@/lib/utils';
import type { Finding } from '@/lib/pr-health';

interface FindingsPanelProps {
  findings: Finding[];
  findingsTotal: number;
  snoozedFindings: Finding[];
  snoozedTotal: number;
  pendingIds: Set<string>;
  loadingMore: boolean;
  exactCount: number | null;
  loadingExactCount: boolean;
  showSnoozed: boolean;
  canManage: boolean;
  onSnooze?: (findingId: string, days?: number) => void;
  onDismiss?: (findingId: string) => void;
  onWake?: (findingId: string) => void;
  onLoadMore: () => void;
  onLoadExactCount: () => void;
  onToggleSnoozed: () => void;
}

export function FindingsPanel({
  findings,
  findingsTotal,
  snoozedFindings,
  snoozedTotal,
  pendingIds,
  loadingMore,
  exactCount,
  loadingExactCount,
  showSnoozed,
  canManage,
  onSnooze,
  onDismiss,
  onWake,
  onLoadMore,
  onLoadExactCount,
  onToggleSnoozed,
}: FindingsPanelProps) {
  const loadMoreRef = useRef<HTMLButtonElement>(null);
  const scrollAnchorRef = useRef<number | null>(null);

  const handleLoadMore = () => {
    if (loadMoreRef.current) {
      scrollAnchorRef.current = loadMoreRef.current.getBoundingClientRect().top;
    }
    onLoadMore();
  };

  useEffect(() => {
    if (scrollAnchorRef.current === null || !loadMoreRef.current) return;
    const newTop = loadMoreRef.current.getBoundingClientRect().top;
    const drift = newTop - scrollAnchorRef.current;
    if (Math.abs(drift) > 1) {
      window.scrollBy(0, drift);
    }
    scrollAnchorRef.current = null;
  }, [findings.length]);

  return (
    <div className="rounded-xl border border-edge bg-surface-secondary p-5 space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="text-xs font-medium uppercase tracking-wider text-content-tertiary">
          Active Alerts
        </h2>
        <span className="text-xs text-content-tertiary">
          {findingsTotal > findings.length
            ? <>Showing {findings.length} of <BoundedCount count={findingsTotal} limit={500} noun="findings" /></>
            : <><BoundedCount count={findingsTotal} limit={500} noun="findings" /> total</>}
          {findingsTotal >= 500 && !exactCount && (
            <button
              className="text-2xs text-accent hover:text-accent-muted transition-colors ml-1"
              disabled={loadingExactCount}
              onClick={onLoadExactCount}
            >
              {loadingExactCount ? 'Counting...' : 'Load exact count'}
            </button>
          )}
          {exactCount !== null && (
            <span className="text-xs text-content-tertiary ml-1">({exactCount.toLocaleString()} total)</span>
          )}
        </span>
      </div>

      {findings.length === 0 ? (
        <div className="text-center py-8">
          <ShieldCheck className="h-8 w-8 text-success mx-auto mb-2" />
          <p className="text-sm text-content-secondary">
            {snoozedTotal > 0 ? 'No active alerts right now' : 'No open PRs — your repo is healthy!'}
          </p>
          <p className="text-xs text-content-tertiary">
            {snoozedTotal > 0
              ? `${snoozedTotal} finding${snoozedTotal > 1 ? 's' : ''} snoozed`
              : "We'll notify you when a new PR needs attention."}
          </p>
        </div>
      ) : (
        <>
          <div className="space-y-0.5" role="list" aria-label="Active PR health alerts">
            {findings.map((f, i) => (
              <AlertCard
                key={f.id ?? `${f.prNumber}-${f.rule}`}
                finding={f}
                index={i}
                onSnooze={canManage ? onSnooze : undefined}
                onDismiss={canManage ? onDismiss : undefined}
                pending={pendingIds.has(f.id ?? '')}
              />
            ))}
          </div>
          {findings.length < findingsTotal && (
            <div className="flex justify-center mt-4">
              <Button
                ref={loadMoreRef}
                variant="secondary"
                size="sm"
                disabled={loadingMore}
                onClick={handleLoadMore}
                aria-label={findingsTotal >= 500 ? 'Load more findings' : `Load ${findingsTotal - findings.length} more findings`}
              >
                {loadingMore
                  ? 'Loading...'
                  : findingsTotal >= 500
                    ? 'Show more'
                    : `Show more (${findingsTotal - findings.length} remaining)`}
              </Button>
            </div>
          )}
        </>
      )}

      {snoozedTotal > 0 && (
        <div className="mt-4">
          <button
            onClick={onToggleSnoozed}
            aria-expanded={showSnoozed}
            className="flex items-center gap-2 text-sm text-content-secondary hover:text-content-primary transition-colors"
          >
            <Moon className="h-3.5 w-3.5" />
            <span>{snoozedTotal} snoozed</span>
            <ChevronDown className={cn('h-3 w-3 transition-transform', showSnoozed && 'rotate-180')} />
          </button>
          <AnimatePresence>
            {showSnoozed && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                className="mt-3 space-y-0.5 overflow-hidden"
              >
                {snoozedFindings.map((f, i) => (
                  <AlertCard
                    key={f.id}
                    finding={f}
                    index={i}
                    onWake={canManage ? onWake : undefined}
                    pending={pendingIds.has(f.id ?? '')}
                    snoozed
                  />
                ))}
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      )}
    </div>
  );
}

'use client';

import { motion, useReducedMotion } from 'framer-motion';
import Link from 'next/link';
import { cn } from '@/lib/utils';
import { InfoTooltip } from '@/components/ui/info-tooltip';

interface ConfidenceMeterProps {
  verifiedCount: number;
  totalCount: number;
  staleCount: number;
  unverifiedCount: number;
  freezeWindowsEnforced: boolean;
}

export function ConfidenceMeter({
  verifiedCount,
  totalCount,
  staleCount,
  unverifiedCount,
  freezeWindowsEnforced,
}: ConfidenceMeterProps) {
  const prefersReducedMotion = useReducedMotion();

  let confidence = 100;
  if (totalCount > 0) {
    const unverifiedPenalty = (unverifiedCount / totalCount) * 40;
    const stalePenalty = (staleCount / totalCount) * 20;
    confidence -= unverifiedPenalty + stalePenalty;
  }
  if (!freezeWindowsEnforced) confidence -= 10;
  confidence = Math.max(0, Math.min(100, Math.round(confidence / 5) * 5));

  const isFirstRun = unverifiedCount === totalCount && totalCount > 0;
  const displayConfidence = isFirstRun ? Math.max(confidence, 70) : confidence;

  const colorClass = displayConfidence >= 90
    ? 'bg-success'
    : displayConfidence >= 70
      ? 'bg-warning'
      : 'bg-danger';

  return (
    <div className="rounded-xl border border-edge bg-surface-secondary/50 p-5">
      <div className="flex items-center justify-between mb-3">
        <h3 className="text-sm font-medium text-content-primary">
          System Confidence
          <InfoTooltip text="Measures how much you can trust the data on this dashboard. Based on verification freshness, data gaps, and enforcement coverage." />
        </h3>
        <span className={cn(
          'text-sm font-mono font-bold',
          displayConfidence >= 90 ? 'text-success' : displayConfidence >= 70 ? 'text-warning' : 'text-danger'
        )}>
          {displayConfidence}%
        </span>
      </div>
      <div className="h-2 rounded-full bg-surface-tertiary overflow-hidden">
        <motion.div
          className={cn('h-full rounded-full', colorClass)}
          initial={prefersReducedMotion ? { width: `${displayConfidence}%` } : { width: '0%' }}
          animate={{ width: `${displayConfidence}%` }}
          transition={prefersReducedMotion ? undefined : { duration: 0.4, type: 'spring', stiffness: 80, damping: 15 }}
          role="progressbar"
          aria-valuenow={displayConfidence}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label={`System confidence: ${displayConfidence}% — ${displayConfidence >= 90 ? 'High' : displayConfidence >= 70 ? 'Moderate' : 'Low'}`}
        />
      </div>
      <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-2xs text-content-tertiary">
        <span>{verifiedCount} of {totalCount} verified recently</span>
        {unverifiedCount > 0 && (
          <Link href="/integrations?tab=health&filter=unverified" className="text-warning hover:text-warning/80 transition-colors">
            <span className="inline-block w-1.5 h-1.5 rounded-full bg-warning mr-1 align-middle" aria-hidden="true" />
            {unverifiedCount} pending first check
          </Link>
        )}
        {staleCount > 0 && (
          <Link href="/integrations?tab=health&filter=stale" className="hover:text-content-secondary transition-colors">
            <span className="inline-block w-1.5 h-1.5 rounded-full bg-content-tertiary/40 mr-1 align-middle" aria-hidden="true" />
            {staleCount} stale
          </Link>
        )}
      </div>
      {isFirstRun && (
        <p className="text-2xs text-content-tertiary mt-1.5">
          Confidence increases automatically as health checks complete. First checks run within 30 minutes.
        </p>
      )}
    </div>
  );
}

'use client';

import { motion, useReducedMotion } from 'framer-motion';
import { cn } from '@/lib/utils';
import { Tooltip } from '@/components/ui/tooltip';

interface CoverageBarProps {
  covered: number;
  total: number;
  className?: string;
}

export function CoverageBar({ covered, total, className }: CoverageBarProps) {
  const reducedMotion = useReducedMotion();
  const pct = total > 0 ? covered / total : 0;
  const clampedPct = Math.min(pct, 1);

  return (
    <Tooltip content="Repos with at least one active policy targeting them. Enforcement level varies per policy." side="top">
      <div
        role="progressbar"
        aria-valuenow={covered}
        aria-valuemin={0}
        aria-valuemax={total}
        aria-label={`Enforcement coverage: ${covered} of ${total} repos covered. ${Math.round(pct * 100)}%.`}
        className={cn('w-full', className)}
      >
        <div className="flex items-center justify-between gap-3 mb-1">
          <span className="text-2xs text-content-tertiary truncate">
            Enforcement coverage: {covered} of {total} repos covered by active policies
          </span>
          <span className="text-2xs font-mono text-content-secondary shrink-0">
            {Math.round(Math.min(pct, 1) * 100)}%
          </span>
        </div>
        <div className="h-2 w-full rounded-full bg-surface-secondary overflow-hidden">
          <motion.div
            className="h-full rounded-full bg-accent"
            initial={reducedMotion ? { width: `${clampedPct * 100}%` } : { width: 0 }}
            animate={{ width: `${clampedPct * 100}%` }}
            transition={reducedMotion ? { duration: 0 } : { duration: 0.4, ease: 'easeOut' }}
          />
        </div>
      </div>
    </Tooltip>
  );
}

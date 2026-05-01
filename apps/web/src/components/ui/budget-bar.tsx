'use client';

import { motion, useReducedMotion } from 'framer-motion';
import { cn } from '@/lib/utils';

interface BudgetBarProps {
  current: number;
  limit: number;
  label?: string;
  unit?: string;
  warningThreshold?: number;
  dangerThreshold?: number;
  showAmount?: boolean;
  statusLabel?: string;
}

function getZone(pct: number, warn: number, danger: number) {
  if (pct >= danger) return { color: 'bg-danger', text: 'Over limit' } as const;
  if (pct >= warn) return { color: 'bg-warning', text: 'Watch' } as const;
  return { color: 'bg-success', text: 'On track' } as const;
}

export function BudgetBar({
  current,
  limit,
  label,
  unit,
  warningThreshold = 0.8,
  dangerThreshold = 1.0,
  showAmount = false,
  statusLabel,
}: BudgetBarProps) {
  const reducedMotion = useReducedMotion();
  const pct = limit > 0 ? current / limit : 0;
  const clampedPct = Math.min(pct, 1);
  const zone = getZone(pct, warningThreshold, dangerThreshold);

  return (
    <div
      role="progressbar"
      aria-valuenow={current}
      aria-valuemin={0}
      aria-valuemax={limit}
      aria-label={`${label ?? 'Progress'}: ${current} of ${limit}${unit ? ` ${unit}` : ''}. ${Math.round(pct * 100)}% used.`}
    >
      {(label || showAmount) && (
        <div className="flex items-center justify-between mb-1.5">
          {label && (
            <span className="text-2xs font-medium uppercase tracking-wider text-content-tertiary">
              {label}
            </span>
          )}
          {showAmount && (
            <span className="text-xs font-mono text-content-secondary">
              {current} / {limit} {unit}
            </span>
          )}
        </div>
      )}
      <div className="h-2 w-full rounded-full bg-surface-secondary overflow-hidden">
        <motion.div
          className={cn('h-full rounded-full', zone.color)}
          initial={reducedMotion ? { width: `${clampedPct * 100}%` } : { width: 0 }}
          animate={{ width: `${clampedPct * 100}%` }}
          transition={reducedMotion ? { duration: 0 } : { duration: 0.4, ease: 'easeOut' }}
        />
      </div>
      <div className="flex items-center justify-between mt-1">
        <span className={cn('text-2xs font-medium', zone.color === 'bg-success' ? 'text-success' : zone.color === 'bg-warning' ? 'text-warning' : 'text-danger')}>
          {statusLabel ?? zone.text}
        </span>
        <span className="text-2xs text-content-tertiary">
          {Math.round(pct * 100)}%
        </span>
      </div>
    </div>
  );
}

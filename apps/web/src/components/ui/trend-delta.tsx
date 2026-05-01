'use client';

import { cn } from '@/lib/utils';

interface TrendDeltaProps {
  current: number;
  previous: number;
  format?: 'percent' | 'absolute' | 'duration';
  inverted?: boolean;
  size?: 'sm' | 'md';
}

export function TrendDelta({
  current,
  previous,
  format = 'percent',
  inverted = false,
  size = 'sm',
}: TrendDeltaProps) {
  if (previous === 0 && current === 0) return null;

  const diff = current - previous;
  if (diff === 0) {
    return (
      <span className={cn('text-content-tertiary', size === 'sm' ? 'text-2xs' : 'text-xs')}>
        — No change
      </span>
    );
  }

  const isPositive = diff > 0;
  const isGood = inverted ? !isPositive : isPositive;
  const arrow = isPositive ? '▲' : '▼';

  let label: string;
  if (format === 'percent') {
    const pct = previous !== 0 ? Math.abs(Math.round((diff / previous) * 100)) : 100;
    label = `${pct}%`;
  } else if (format === 'duration') {
    label = `${Math.abs(diff)}d`;
  } else {
    label = `${Math.abs(diff)}`;
  }

  return (
    <span
      className={cn(
        'inline-flex items-center gap-0.5 font-medium',
        size === 'sm' ? 'text-2xs' : 'text-xs',
        isGood ? 'text-success' : 'text-danger',
      )}
    >
      <span aria-hidden="true">{arrow}</span>
      <span>{isPositive ? '+' : '-'}{label}</span>
    </span>
  );
}

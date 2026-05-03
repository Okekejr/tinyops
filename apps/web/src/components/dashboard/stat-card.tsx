'use client';

import { TrendingUp, TrendingDown } from 'lucide-react';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';

interface StatCardProps {
  label: string;
  value: string;
  previousValue?: number;
  currentValue?: number;
  suffix?: string;
  loading?: boolean;
  justRefreshed?: boolean;
}

function getTrendPercent(current: number, previous: number): number | null {
  if (previous === 0 && current === 0) return null;
  if (previous === 0) return 100;
  return Math.round(((current - previous) / previous) * 100);
}

export function StatCard({ label, value, previousValue, currentValue, suffix, loading, justRefreshed }: StatCardProps) {
  const trend = currentValue != null && previousValue != null
    ? getTrendPercent(currentValue, previousValue)
    : null;

  const isPositive = trend !== null && trend >= 0;

  return (
    <div className={cn('rounded-xl border border-edge bg-surface-secondary p-5 h-full', justRefreshed && 'data-pulse')}>
      <p className="text-2xs font-medium uppercase tracking-wider text-content-tertiary mb-3">
        {label}
      </p>
      {loading ? (
        <Skeleton className="h-8 w-24" />
      ) : (
        <div className="flex items-end gap-2">
          <span className="text-2xl font-semibold font-mono text-content-primary">
            {value}
          </span>
          {suffix && (
            <span className="text-sm text-content-tertiary mb-0.5">{suffix}</span>
          )}
        </div>
      )}
      {!loading && trend !== null && (
        <div
          className={cn(
            'flex items-center gap-1 mt-2 text-xs',
            isPositive ? 'text-accent' : 'text-danger',
          )}
          aria-label={`${isPositive ? 'Up' : 'Down'} ${Math.abs(trend)}% from previous period`}
        >
          {isPositive ? (
            <TrendingUp className="h-3 w-3" />
          ) : (
            <TrendingDown className="h-3 w-3" />
          )}
          <span>{isPositive ? '+' : ''}{trend}%</span>
          <span className="text-content-tertiary">vs prev</span>
        </div>
      )}
    </div>
  );
}

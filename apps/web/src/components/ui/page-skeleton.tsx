'use client';

import { useState, useEffect } from 'react';
import { cn } from '@/lib/utils';
import { Skeleton } from '@/components/ui/skeleton';
import { TimeoutSkeleton } from '@/components/ui/timeout-skeleton';

const gridColsMap: Record<number, string> = {
  1: 'grid-cols-1',
  2: 'grid-cols-2 md:grid-cols-2',
  3: 'grid-cols-1 md:grid-cols-3',
  4: 'grid-cols-2 md:grid-cols-4',
  5: 'grid-cols-2 md:grid-cols-5',
  6: 'grid-cols-3 md:grid-cols-6',
};

interface PageSkeletonProps {
  children: React.ReactNode;
  delay?: number;
  timeoutMs?: number;
  onRetry?: () => void;
}

function Header({ className }: { className?: string }) {
  return (
    <div className={cn('flex items-center justify-between mb-8 animate-fade-stagger', className)}
         style={{ animationDelay: '0ms' }}>
      <Skeleton className="h-7 w-36" />
      <Skeleton className="h-9 w-32 rounded-lg" />
    </div>
  );
}

function MetricGrid({ cols = 4, className }: { cols?: number; className?: string }) {
  return (
    <div className={cn('grid gap-4 mb-6', gridColsMap[cols] ?? 'grid-cols-4', className)}>
      {Array.from({ length: cols }).map((_, i) => (
        <div key={i} className="rounded-xl border border-edge p-4 space-y-2 animate-fade-stagger"
             style={{ animationDelay: `${Math.min((i + 1) * 40, 200)}ms` }}>
          <Skeleton className="h-3 w-16" />
          <Skeleton className="h-6 w-20" />
        </div>
      ))}
    </div>
  );
}

function List({ rows = 5, className }: { rows?: number; className?: string }) {
  return (
    <div className={cn('space-y-2', className)}>
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i}
             className="flex items-center gap-4 p-4 rounded-xl border border-edge animate-fade-stagger"
             style={{ animationDelay: `${Math.min(80 + i * 40, 280)}ms` }}>
          <Skeleton className="h-4 w-40" />
          <Skeleton className="h-4 w-20" />
          <Skeleton className="h-4 w-24 ml-auto" />
        </div>
      ))}
    </div>
  );
}

function Cards({ cols = 3, rows = 2, className }: { cols?: number; rows?: number; className?: string }) {
  return (
    <div className={cn('grid gap-3', gridColsMap[cols] ?? 'grid-cols-3', className)}>
      {Array.from({ length: cols * rows }).map((_, i) => (
        <div key={i}
             className="rounded-xl border border-edge p-5 space-y-3 animate-fade-stagger"
             style={{ animationDelay: `${Math.min(80 + i * 40, 280)}ms` }}>
          <div className="flex items-center gap-3">
            <Skeleton className="h-8 w-8 rounded-full" />
            <Skeleton className="h-4 w-32" />
          </div>
          <Skeleton className="h-4 w-3/4" />
          <Skeleton className="h-8 w-20 rounded-lg" />
        </div>
      ))}
    </div>
  );
}

function Chart({ className }: { className?: string }) {
  return (
    <div className={cn('rounded-xl border border-edge p-4 animate-fade-stagger', className)}
         style={{ animationDelay: '120ms' }}>
      <Skeleton className="h-3 w-24 mb-4" />
      <Skeleton className="h-48 w-full rounded-lg" />
    </div>
  );
}

export function PageSkeleton({ children, delay = 0, timeoutMs, onRetry }: PageSkeletonProps) {
  const [visible, setVisible] = useState(delay === 0);

  useEffect(() => {
    if (delay === 0) return;
    const timer = setTimeout(() => setVisible(true), delay);
    return () => clearTimeout(timer);
  }, [delay]);

  if (!visible) return null;

  return (
    <TimeoutSkeleton timeoutMs={timeoutMs} onRetry={onRetry}>
      {children}
    </TimeoutSkeleton>
  );
}

PageSkeleton.Header = Header;
PageSkeleton.MetricGrid = MetricGrid;
PageSkeleton.List = List;
PageSkeleton.Cards = Cards;
PageSkeleton.Chart = Chart;

export { Header as PageSkeletonHeader };
export { MetricGrid as PageSkeletonMetricGrid };
export { List as PageSkeletonList };
export { Cards as PageSkeletonCards };
export { Chart as PageSkeletonChart };

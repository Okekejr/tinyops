'use client';

import { useEffect, useState } from 'react';
import { cn } from '@/lib/utils';

interface FreshnessIndicatorProps {
  lastUpdated: Date | null;
  staleAfterMs?: number;
  className?: string;
}

export function FreshnessIndicator({ lastUpdated, staleAfterMs = 5 * 60_000, className }: FreshnessIndicatorProps) {
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(timer);
  }, []);

  if (!lastUpdated) return null;

  const diffMs = now.getTime() - lastUpdated.getTime();
  const diffMin = Math.floor(diffMs / 60_000);

  let label: string;
  const stale = diffMs > staleAfterMs;

  if (diffMin < 1) {
    label = 'Just now';
  } else if (diffMin < 60) {
    label = `${diffMin}m ago`;
  } else {
    label = `${Math.floor(diffMin / 60)}h ago`;
  }

  return (
    <span
      className={cn(
        'text-[11px] tabular-nums',
        stale ? 'text-warning' : 'text-content-quaternary',
        className,
      )}
      title={lastUpdated.toLocaleTimeString()}
    >
      {stale
        ? <span className="inline-block h-1.5 w-1.5 rounded-full bg-warning/60 mr-1 align-middle" />
        : <span className="inline-block h-1.5 w-1.5 rounded-full bg-success/60 mr-1 align-middle animate-pulse" />
      }
      {label}
    </span>
  );
}

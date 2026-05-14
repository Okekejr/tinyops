'use client';

import { useState, useEffect, useMemo } from 'react';
import { useReducedMotion } from 'framer-motion';
import { RefreshCw, Loader2 } from 'lucide-react';
import { useConnectionStatus } from '@/components/providers/connection-status-provider';
import { cn } from '@/lib/utils';

interface DataFreshnessProps {
  lastSuccessAt: Date | null;
  isStale: boolean;
  isWarning: boolean;
  isFetching?: boolean;
  onRetry?: () => void;
  className?: string;
}

export function DataFreshness({ lastSuccessAt, isStale, isWarning, isFetching, onRetry, className }: DataFreshnessProps) {
  const reducedMotion = useReducedMotion();
  const { status: globalStatus } = useConnectionStatus();
  const [relativeTime, setRelativeTime] = useState('');

  useEffect(() => {
    if (!lastSuccessAt) return;
    const update = () => {
      const diffMs = Date.now() - lastSuccessAt.getTime();
      if (diffMs < 60_000) { setRelativeTime('just now'); return; }
      const mins = Math.floor(diffMs / 60_000);
      if (mins < 60) { setRelativeTime(`${mins}m ago`); return; }
      const hours = Math.floor(mins / 60);
      setRelativeTime(`${hours}h ago`);
    };
    update();
    const interval = setInterval(update, isStale ? 10_000 : 30_000);
    return () => clearInterval(interval);
  }, [lastSuccessAt, isStale]);

  const ariaTime = useMemo(() => {
    if (!lastSuccessAt) return 'unknown';
    const diffMs = Date.now() - lastSuccessAt.getTime();
    if (diffMs < 60_000) return 'less than a minute ago';
    const mins = Math.floor(diffMs / 60_000);
    if (mins === 1) return 'one minute ago';
    if (mins < 60) return `${mins} minutes ago`;
    const hours = Math.floor(mins / 60);
    if (hours === 1) return 'one hour ago';
    return `${hours} hours ago`;
  }, [lastSuccessAt]);

  if (globalStatus === 'disconnected' || globalStatus === 'degraded') return null;
  if (!isStale && !isWarning) return null;

  const message = isStale
    ? `Connection issue — last refreshed ${relativeTime}`
    : `Data may be outdated — last refreshed ${relativeTime}`;

  return (
    <div
      className={cn(
        'flex items-center gap-1.5 text-xs transition-opacity transition-colors',
        reducedMotion ? 'duration-0' : 'duration-300',
        isStale ? 'text-warning' : 'text-content-tertiary',
        className,
      )}
      role="status"
      aria-live="polite"
      aria-label={`Data last updated ${ariaTime}${isStale ? '. Connection may be lost.' : ''}`}
    >
      <span>{message}</span>
      {isFetching && isStale ? (
        <span className="inline-flex items-center gap-0.5 text-content-tertiary">
          <Loader2 className="h-2.5 w-2.5 animate-spin" />
          <span>Refreshing...</span>
        </span>
      ) : onRetry ? (
        <button
          onClick={onRetry}
          className="inline-flex items-center gap-0.5 text-accent hover:text-accent/80 transition-colors"
          aria-label="Refresh data now"
        >
          <RefreshCw className="h-2.5 w-2.5" />
          <span>Refresh</span>
        </button>
      ) : null}
    </div>
  );
}

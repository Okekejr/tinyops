'use client';

import { useState, useEffect } from 'react';
import { AlertTriangle, RefreshCw, ExternalLink } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { apiClient } from '@/lib/api-client';
import { toast } from 'sonner';
import { formatRelativeTime } from '@/lib/format-relative-time';

interface DegradedTimelineProps {
  degradedAt: string | null;
  degradedReason: string | null;
  recoveryAttempts: number;
  lastRecoveryAt?: string | null;
  onReactivate?: () => void;
  maxAttempts?: number;
}

export function DegradedTimeline({ degradedAt, degradedReason, recoveryAttempts, lastRecoveryAt, onReactivate, maxAttempts = 3 }: DegradedTimelineProps) {
  const [retrying, setRetrying] = useState(false);
  const [cooldown, setCooldown] = useState(0);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setInterval(() => setCooldown(c => c - 1), 1000);
    return () => clearInterval(timer);
  }, [cooldown]);

  if (!degradedAt) return null;

  const stalled = recoveryAttempts >= maxAttempts;

  const handleRetry = async () => {
    setRetrying(true);
    try {
      const result = await apiClient.retryPrHealthRecovery();
      if (result.status === 'success') {
        toast.success('Recovery check passed — your PR Health is restoring');
      } else if (result.status === 'checking') {
        toast.info('Recovery in progress — we\'ll notify you when complete');
      } else {
        toast.warning('Still failing — try re-authorizing GitHub or contact support');
      }
      setCooldown(60);
    } catch {
      toast.error('Could not trigger recovery. Try again later.');
    } finally {
      setRetrying(false);
    }
  };

  return (
    <div className={cn(
      'rounded-xl border p-4 space-y-2',
      stalled ? 'border-red-500/20 bg-red-500/[0.02]' : 'border-amber-500/20 bg-amber-500/[0.02]',
    )}>
      <div className="flex items-start gap-2.5">
        <AlertTriangle className={cn('w-4 h-4 mt-0.5 shrink-0', stalled ? 'text-red-400' : 'text-amber-400')} />
        <div className="flex-1 space-y-1">
          <p className="text-sm font-medium text-content-primary">
            {stalled ? 'Recovery stalled' : 'PR Health is degraded'}
          </p>
          <p className="text-xs text-content-tertiary">
            Since {formatRelativeTime(degradedAt)}
            {degradedReason && ` — ${degradedReason}`}
          </p>
          <p className="text-xs text-content-tertiary">
            {stalled
              ? `${recoveryAttempts}/${maxAttempts} attempts failed`
              : `Auto-recovery: ${recoveryAttempts} attempt${recoveryAttempts !== 1 ? 's' : ''} failed (${maxAttempts - recoveryAttempts} remaining)`}
          </p>
          {!stalled && (
            <p className="text-2xs text-content-tertiary">Next check: ~15 minutes</p>
          )}
        </div>
      </div>

      <div className="flex items-center gap-2 pt-1">
        {stalled && (
          <Button
            size="sm"
            variant="secondary"
            onClick={handleRetry}
            disabled={retrying || cooldown > 0}
          >
            <RefreshCw className={cn('w-3 h-3 mr-1.5', retrying && 'animate-spin')} />
            {cooldown > 0 ? `Try again in ${cooldown}s` : 'Retry now'}
          </Button>
        )}
        <a
          href="https://docs.tinyops.cc/pr-health/troubleshooting"
          target="_blank"
          rel="noopener noreferrer"
          className="text-xs text-accent hover:text-accent/80 inline-flex items-center gap-1"
        >
          What you can try <ExternalLink className="w-2.5 h-2.5" />
        </a>
      </div>
    </div>
  );
}

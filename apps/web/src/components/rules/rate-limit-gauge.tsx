'use client';

import { usePoll } from '@/hooks/use-poll';
import { apiClient } from '@/lib/api-client';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';

interface RateLimitGaugeProps {
  ruleId: string;
}

export function RateLimitGauge({ ruleId }: RateLimitGaugeProps) {
  const { data, loading, error } = usePoll(
    () => apiClient.getRateLimitStatus(ruleId),
    30_000,
  );

  if (error) {
    return (
      <div className="rounded-lg border border-edge bg-surface-secondary px-3 py-2">
        <p className="text-2xs text-content-tertiary">Rate limit data temporarily unavailable.</p>
      </div>
    );
  }
  if (loading && !data) {
    return <Skeleton className="h-8 w-full rounded-lg" />;
  }
  if (!data) return null;

  const isBackupMode = data.mode === 'memory-fallback';
  const hasData = data.current !== null && data.current !== undefined;
  const percentage = hasData && data.limit > 0 ? Math.min(100, Math.round((data.current! / data.limit) * 100)) : null;

  if (isBackupMode || !hasData) {
    return (
      <div className="rounded-lg border border-edge bg-surface-secondary px-3 py-2">
        <p className="text-2xs text-content-tertiary">
          {isBackupMode
            ? `Rate limiting active via backup method. Exact usage unavailable. Limit: ${data.limit}/min.`
            : 'No webhook traffic yet. Usage will appear here once this rule receives its first delivery.'}
        </p>
        {isBackupMode && (
          <p className="text-2xs text-content-tertiary mt-0.5">Limits may be slightly more lenient during this period.</p>
        )}
      </div>
    );
  }

  const barColor = percentage !== null && percentage >= 85
    ? 'bg-status-danger'
    : percentage !== null && percentage >= 60
      ? 'bg-status-warning'
      : 'bg-accent';

  const glowClass = percentage === 100 ? 'shadow-[0_0_8px_rgb(var(--status-danger)/0.3)]' : '';

  return (
    <div className="rounded-lg border border-edge bg-surface-secondary px-3 py-2">
      <div className="flex items-center justify-between mb-1.5">
        <span className="text-2xs text-content-tertiary">Webhook Rate Limit</span>
        <span className="text-2xs text-content-secondary font-mono">
          {data.current}/{data.limit} per min
        </span>
      </div>
      <div
        className={cn('h-1.5 rounded-full bg-edge overflow-hidden', glowClass)}
        role="progressbar"
        aria-valuenow={data.current ?? 0}
        aria-valuemin={0}
        aria-valuemax={data.limit}
        aria-label="Webhook rate limit usage"
      >
        <div
          className={cn('h-full rounded-full rate-gauge-fill', barColor)}
          style={{ width: `${percentage}%` }}
        />
      </div>
      <div className="flex items-center justify-between mt-1" aria-live="polite">
        <span className="text-2xs text-content-tertiary">{percentage}% used</span>
        {data.resetsAt && (
          <span className="text-2xs text-content-tertiary">
            Resets in {Math.max(0, Math.ceil((new Date(data.resetsAt).getTime() - Date.now()) / 1000))}s
          </span>
        )}
      </div>
    </div>
  );
}

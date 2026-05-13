'use client';

import type { RateLimiterDetail } from '@tinyops/shared';

interface RateLimiterCardProps {
  limiter: RateLimiterDetail;
}

function formatWindow(ms: number): string {
  if (ms >= 60_000) return `${Math.round(ms / 60_000)}m window`;
  return `${Math.round(ms / 1000)}s window`;
}

function formatTimeAgo(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  if (diff < 60_000) return 'just now';
  if (diff < 3_600_000) return `${Math.round(diff / 60_000)}m ago`;
  if (diff < 86_400_000) return `${Math.round(diff / 3_600_000)}h ago`;
  return `${Math.round(diff / 86_400_000)}d ago`;
}

function getLoadColor(load: number): string {
  if (load >= 90) return 'bg-red-500';
  if (load >= 70) return 'bg-amber-500';
  return 'bg-emerald-500';
}

export function RateLimiterCard({ limiter }: RateLimiterCardProps) {
  const isRedis = limiter.mode === 'redis';
  const modeBadgeClasses = isRedis
    ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20'
    : 'bg-amber-500/10 text-amber-400 border border-amber-500/20';
  const topBarColor = isRedis ? 'from-emerald-500 to-emerald-400' : 'from-amber-500 to-amber-400';

  return (
    <div
      className="relative overflow-hidden rounded-lg border border-edge bg-surface-primary"
      role="meter"
      aria-valuenow={limiter.currentLoad}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={`Rate limiter ${limiter.name}: ${limiter.mode}, ${limiter.currentLoad}% capacity`}
    >
      <div className={`h-0.5 bg-gradient-to-r ${topBarColor}`} />
      <div className="p-3">
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium text-content-primary">{limiter.name}</span>
          <span className={`rounded-full px-1.5 py-0.5 text-2xs font-medium ${modeBadgeClasses}`}>
            {isRedis ? 'Redis' : 'Fallback'}
          </span>
        </div>

        <div className="mt-2.5">
          <div className="flex items-center justify-between text-2xs text-content-tertiary">
            <span>{limiter.currentLoad}% load</span>
            <span>{formatWindow(limiter.windowMs)}</span>
          </div>
          <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-surface-tertiary">
            <div
              className={`h-full rounded-full transition-all duration-500 ${getLoadColor(limiter.currentLoad)}`}
              style={{ width: `${Math.min(100, limiter.currentLoad)}%` }}
            />
          </div>
        </div>

        {limiter.currentLoad > 80 && (
          <span className="mt-2 inline-block rounded bg-amber-500/10 px-1.5 py-0.5 text-2xs text-amber-400">
            High load
          </span>
        )}

        {limiter.transitionedAt && (
          <p className="mt-2 text-2xs text-content-quaternary">
            Transitioned {formatTimeAgo(limiter.transitionedAt)}
          </p>
        )}
      </div>
    </div>
  );
}

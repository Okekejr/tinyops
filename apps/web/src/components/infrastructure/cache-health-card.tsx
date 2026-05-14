'use client';

import type { CacheHealthEntry } from '@tinyops/shared';

interface CacheHealthCardProps {
  cache: CacheHealthEntry;
}

const NAME_LABELS: Record<string, string> = {
  'executor-org-plan': 'Org Plan Cache',
  'throttle-policy-retry': 'Policy Retry',
  'throttle-test-digest': 'Test Digest',
};

function formatTtl(ms: number): string {
  if (ms >= 3_600_000) return `${Math.round(ms / 3_600_000)}h`;
  if (ms >= 60_000) return `${Math.round(ms / 60_000)}m`;
  return `${Math.round(ms / 1000)}s`;
}

function getFillBarColor(ratio: number): string {
  if (ratio > 0.95) return 'from-red-500 to-red-400';
  if (ratio > 0.9) return 'from-amber-500 to-amber-400';
  if (ratio > 0.7) return 'from-amber-400 to-emerald-400';
  return 'from-emerald-500 to-emerald-400';
}

export function CacheHealthCard({ cache }: CacheHealthCardProps) {
  const label = NAME_LABELS[cache.name] ?? cache.name;
  const fillPercent = Math.round(cache.fillRatio * 100);
  const isEmpty = cache.currentSize === 0;

  return (
    <div
      className={`overflow-hidden rounded-lg border border-edge bg-surface-primary ${isEmpty ? 'bg-emerald-500/[0.02]' : ''}`}
      role="meter"
      aria-valuenow={fillPercent}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={`Cache ${label}: ${fillPercent}% capacity used`}
    >
      <div className="p-3">
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium text-content-primary">{label}</span>
          <span className="text-2xs text-content-tertiary">
            {cache.currentSize}/{cache.capacity}
          </span>
        </div>

        <div className="mt-2.5">
          <div className="h-1 w-full overflow-hidden rounded-full bg-surface-tertiary">
            <div
              className={`h-full rounded-full bg-gradient-to-r transition-all duration-500 ${getFillBarColor(cache.fillRatio)}`}
              style={{ width: `${fillPercent}%` }}
            />
          </div>
        </div>

        <div className="mt-2.5 grid grid-cols-3 gap-2">
          <div>
            <p className="text-2xs text-content-quaternary">Hit rate</p>
            <p className="text-xs text-content-secondary">{Math.round(cache.hitRate * 100)}%</p>
          </div>
          <div>
            <p className="text-2xs text-content-quaternary">Items cleared</p>
            <p className="text-xs text-content-secondary">{cache.evictionCount}</p>
          </div>
          <div>
            <p className="text-2xs text-content-quaternary">Expiry</p>
            <p className="text-xs text-content-secondary">{formatTtl(cache.ttlMs)}</p>
          </div>
        </div>

        {isEmpty && (
          <p className="mt-2 text-2xs text-emerald-400">Empty — warm-up in progress</p>
        )}
        {cache.fillRatio > 0.95 && (
          <p className="mt-2 text-2xs text-amber-400">Cache at capacity. Evictions are active.</p>
        )}
        {cache.fillRatio > 0.9 && cache.fillRatio <= 0.95 && (
          <p className="mt-2 text-2xs text-content-tertiary">Cache is nearly full. This is normal under high traffic.</p>
        )}
      </div>
    </div>
  );
}

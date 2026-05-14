'use client';

import Link from 'next/link';
import { CreditCard } from 'lucide-react';
import { usePoll } from '@/hooks/use-poll';
import { apiClient } from '@/lib/api-client';
import { Skeleton } from '@/components/ui/skeleton';
import { StatusPulse } from '@/components/ui/status-pulse';
import { formatRelativeFromEpoch } from '@/lib/format-time';
import { BillingSparkline } from '@/components/billing/billing-sparkline';
import type { BillingHealthResponse } from '@tinyops/shared';

export function BillingHealthCard() {
  const { data, loading, error, refresh } = usePoll<BillingHealthResponse>(
    () => apiClient.getBillingHealth(),
    60_000,
  );

  if (loading && !data) {
    return (
      <div className="rounded-xl border border-edge bg-surface-secondary p-5 space-y-2">
        <Skeleton className="h-4 w-24" />
        <Skeleton className="h-3 w-32" />
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="rounded-xl border border-edge bg-surface-secondary p-5 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <CreditCard className="h-4 w-4 text-content-tertiary" />
          <span className="text-xs text-content-tertiary">Billing health unavailable</span>
        </div>
        <button onClick={refresh} className="text-xs text-accent hover:underline">
          Retry
        </button>
      </div>
    );
  }

  if (!data) return null;

  const status = data.syncStatus === 'drift_detected'
    ? 'critical'
    : data.syncStatus === 'stale'
      ? 'warning'
      : 'active';

  const statusLabel = data.syncStatus === 'synced'
    ? 'Synced'
    : data.syncStatus === 'stale'
      ? 'No recent activity'
      : data.syncStatus === 'drift_detected'
        ? 'May need sync'
        : 'No data yet';

  return (
    <Link
      href="/settings?tab=billing"
      className="rounded-xl border border-edge bg-surface-secondary p-5 block transition-all hover:border-accent/30 hover:-translate-y-px focus-visible:ring-2 focus-visible:ring-accent/50 focus-visible:outline-none"
    >
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <CreditCard className="h-4 w-4 text-content-tertiary" />
          <span className="text-xs font-medium text-content-secondary">Billing</span>
        </div>
        <StatusPulse status={status} size="sm" />
      </div>
      <div className="mt-2 space-y-1">
        <p className="text-2xs text-content-tertiary">
          {data.lastProcessedAt
            ? `Last update: ${formatRelativeFromEpoch(data.lastProcessedAt)}`
            : 'Waiting for first billing event'}
        </p>
        {data.syncStatus === 'drift_detected' && (
          <p className="text-2xs text-danger">
            Plan data may be out of sync — click to fix
          </p>
        )}
      </div>
      {data.sparkline && <BillingSparkline data={data.sparkline} />}
      <div role="status" aria-live="polite" className="sr-only">
        Billing health: {statusLabel}.
      </div>
    </Link>
  );
}

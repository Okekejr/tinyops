'use client';

import { useState, useEffect, useRef } from 'react';
import { usePoll } from '@/hooks/use-poll';
import { apiClient } from '@/lib/api-client';
import { WidgetDataError } from '@/components/dashboard/widget-data-error';
import { FreshnessIndicator } from '@/components/ui/freshness-indicator';
import { cn } from '@/lib/utils';
import { Skeleton } from '@/components/ui/skeleton';
import { TimeoutSkeleton } from '@/components/ui/timeout-skeleton';
import { useSystemHealth } from '@/contexts/system-health-context';
import type { WebhookHealthStats } from '@tinyops/shared';

interface KpiProps {
  label: string;
  value: string | number;
  tooltip?: string;
}

function Kpi({ label, value, tooltip }: KpiProps) {
  return (
    <div className="rounded-lg border border-edge bg-surface-primary px-3 py-2.5" title={tooltip} aria-label={`${label}: ${value}`}>
      <p className="text-2xs text-content-tertiary mb-0.5">{label}</p>
      <p className="text-lg font-semibold text-content-primary font-mono">{value}</p>
    </div>
  );
}

export function WebhookHealthWidget() {
  const { data: stats, loading, error, isStale, refresh, lastSuccessAt } = usePoll<WebhookHealthStats>(
    () => apiClient.getWebhookHealthStats('7d'),
    60_000,
  );
  const { data: healthData } = useSystemHealth();

  const [pulse, setPulse] = useState(false);
  const isFirstLoad = useRef(true);
  useEffect(() => {
    if (lastSuccessAt) {
      if (isFirstLoad.current) {
        isFirstLoad.current = false;
        return;
      }
      setPulse(true);
      const t = setTimeout(() => setPulse(false), 600);
      return () => clearTimeout(t);
    }
  }, [lastSuccessAt]);

  if (error && !stats) {
    return <WidgetDataError label="webhook health" onRetry={refresh} retrying={loading} />;
  }

  if (loading && !stats) {
    return (
      <div className="rounded-xl border border-edge bg-surface-secondary p-5">
        <p className="text-xs font-medium text-content-primary mb-3">Webhook Health</p>
        <TimeoutSkeleton
          timeoutMs={8000}
          messages={[
            'Loading webhook stats for the last 7 days...',
            'Almost there. Large delivery volumes take a moment.',
          ]}
        >
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-16 rounded-lg" />
            ))}
          </div>
        </TimeoutSkeleton>
      </div>
    );
  }

  if (!stats || stats.total === 0) {
    return (
      <div className="rounded-xl border border-edge bg-surface-secondary p-5">
        <p className="text-xs font-medium text-content-primary mb-2">Webhook Health</p>
        <p className="text-xs text-content-tertiary py-4 text-center">
          No webhook rules configured. Create a webhook rule to see delivery statistics here.
        </p>
      </div>
    );
  }

  const successRate = stats.total > 0 ? Math.round((stats.accepted / stats.total) * 100) : 0;
  const rateLimitedTotal = stats.rateLimited + stats.throttledDegraded;
  const isBackup = healthData?.rateLimiter === 'memory-fallback';
  const isPolicyBackup = healthData?.policyRateLimiter === 'memory-fallback';
  const dedupMode = healthData?.dedup?.mode;

  return (
    <div className={cn('rounded-xl border border-edge bg-surface-secondary p-5', pulse && 'freshness-pulse')}>
      <div className="flex items-center justify-between mb-3">
        <p className="text-xs font-medium text-content-primary">Webhook Health</p>
        <FreshnessIndicator lastUpdated={lastSuccessAt} />
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-3">
        <Kpi label="Received" value={stats.total.toLocaleString()} />
        <Kpi label="Accepted" value={`${successRate}%`} />
        <Kpi label="Rate Limited" value={rateLimitedTotal} />
        <Kpi
          label="Avg Intake Latency"
          value={stats.avgIntakeLatencyMs !== null ? `${stats.avgIntakeLatencyMs}ms` : '—'}
          tooltip="Average time from webhook receipt to response, excludes downstream action execution"
        />
      </div>

      {isPolicyBackup && (
        <div className="rounded-lg bg-status-warning/5 px-3 py-2 mb-2">
          <div className="flex items-center gap-2" role="status">
            <span className="h-1.5 w-1.5 rounded-full bg-status-warning motion-safe:animate-pulse" />
            <span className="text-2xs text-content-secondary font-medium">
              Policy Rate Limiter: <span aria-label="Policy rate limiter using backup mode">Backup</span>
            </span>
          </div>
        </div>
      )}

      <div className="space-y-1.5">
        <div className="flex items-center gap-2" role="status">
          <span className={`h-1.5 w-1.5 rounded-full ${isBackup ? 'bg-status-warning motion-safe:animate-pulse' : 'bg-status-success'}`} />
          <span className="text-2xs text-content-tertiary">
            Rate Limiter: {isBackup ? <span aria-label="Rate limiter using backup mode">Backup</span> : <span aria-label="Rate limiter healthy">Redis</span>}
          </span>
        </div>
        {!isPolicyBackup && (
          <div className="flex items-center gap-2" role="status">
            <span className="h-1.5 w-1.5 rounded-full bg-status-success" />
            <span className="text-2xs text-content-tertiary">
              Policy Rate Limiter: <span aria-label="Policy rate limiter healthy">Redis</span>
            </span>
          </div>
        )}
        <div className="flex items-center gap-2" role="status">
          <span className={`h-1.5 w-1.5 rounded-full ${dedupMode === 'memory-fallback' ? 'bg-status-warning motion-safe:animate-pulse' : 'bg-status-success'}`} />
          <span className="text-2xs text-content-tertiary">
            Dedup Store: {dedupMode === 'memory-fallback' ? <span aria-label="Dedup store using backup mode">Backup</span> : <span aria-label="Dedup store healthy">Redis</span>}
          </span>
        </div>
      </div>
    </div>
  );
}

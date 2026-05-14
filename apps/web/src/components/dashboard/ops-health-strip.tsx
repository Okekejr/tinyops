'use client';

import { useRef } from 'react';
import { usePoll } from '@/hooks/use-poll';
import { StatusPulse } from '@/components/ui/status-pulse';
import { AlertTriangle } from 'lucide-react';
import Link from 'next/link';
import { apiClient } from '@/lib/api-client';
import type { OpsHealthWithWorkerResponse, OpsHealthStatus } from '@tinyops/shared';

function statusToPulse(status: OpsHealthStatus): 'active' | 'warning' | 'critical' {
  if (status === 'failing') return 'critical';
  if (status === 'degraded') return 'warning';
  return 'active';
}

const indicators = [
  { key: 'scheduler' as const, label: 'Scheduler', href: '/rules?filter=scheduler_failed', degradedHref: '/rules?filter=scheduler_pending' },
  { key: 'executions' as const, label: 'Executions', href: '/rules?filter=timeout' },
  { key: 'policies' as const, label: 'Policies', href: '/settings?tab=security&filter=evaluation_failed', degradedHref: '/policies/gaps' },
  { key: 'approvals' as const, label: 'Approvals', href: '/approvals?tab=history&status=approved_execution_failed' },
  { key: 'sessions' as const, label: 'Sessions', href: '/settings?tab=security' },
];

export function OpsHealthStrip() {
  const { data: rawData, loading, error, refresh } = usePoll<OpsHealthWithWorkerResponse>(
    () => apiClient.getOpsHealth(),
    60_000,
  );
  const prevStatusRef = useRef<string>('healthy');

  const data = rawData ? (() => { const { worker: _w, schedulerConnected: _sc, ...rest } = rawData; return rest; })() : null;

  if (loading && !data) {
    return (
      <div className="col-span-full grid grid-cols-2 md:grid-cols-5 gap-3">
        {Array.from({ length: 5 }).map((_, i) => (
          <div key={i} className={`h-16 rounded-xl border border-edge bg-surface-secondary motion-safe:animate-pulse ${i === 4 ? 'col-span-2 md:col-span-1' : ''}`} />
        ))}
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="col-span-full rounded-xl border border-edge bg-surface-secondary p-4 flex items-center justify-between">
        <span className="text-xs text-content-tertiary">Health status unavailable</span>
        <button onClick={refresh} className="text-xs text-accent hover:underline">Retry</button>
      </div>
    );
  }

  if (!data) return null;

  const hasIssues = Object.values(data).some((d) => d.status !== 'healthy');
  const currentStatus = hasIssues ? 'issues' : 'healthy';
  const statusChanged = prevStatusRef.current !== currentStatus;
  prevStatusRef.current = currentStatus;

  if (!hasIssues) {
    return (
      <div className="col-span-full rounded-xl border border-edge bg-surface-secondary px-4 py-2 flex items-center gap-2">
        <StatusPulse status="active" size="sm" />
        <span className="text-xs text-content-tertiary">All systems operational</span>
      </div>
    );
  }

  return (
    <div className="col-span-full">
      <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {statusChanged
          ? `System health changed: ${Object.entries(data).filter(([, v]) => v.status !== 'healthy').map(([k, v]) => `${k}: ${v.metric}`).join(', ')}`
          : ''}
      </div>

      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        {indicators.map(({ key, label, href, degradedHref }, index) => {
          const indicator = data[key];
          const isFailing = indicator.status === 'failing';
          const isDegraded = indicator.status === 'degraded';
          const isLast = index === indicators.length - 1;
          const resolvedHref = isDegraded && degradedHref ? degradedHref : href;
          return (
            <Link
              key={key}
              href={resolvedHref}
              className={`
                rounded-xl border border-edge p-4 transition-all duration-300 min-w-0
                ${isLast ? 'col-span-2 md:col-span-1' : ''}
                ${isFailing ? 'bg-danger/[0.03] border-danger/20' : isDegraded ? 'bg-warning/[0.03] border-warning/20' : 'bg-surface-secondary'}
                hover:border-accent/30 hover:-translate-y-px
                focus-visible:ring-2 focus-visible:ring-accent/50 focus-visible:outline-none
              `}
              aria-label={`${label}: ${indicator.metric}. ${indicator.attentionCount > 0 ? `${indicator.attentionCount} need attention.` : 'All healthy.'} Click to view details.`}
            >
              <div className="flex items-center gap-2">
                <StatusPulse status={statusToPulse(indicator.status)} size="sm" />
                <span className="text-xs font-medium text-content-tertiary">{label}</span>
                {isFailing && <AlertTriangle className="h-3 w-3 text-danger" />}
              </div>
              <p className="mt-1 text-sm font-medium text-content-primary truncate">{indicator.metric}</p>
            </Link>
          );
        })}
      </div>
    </div>
  );
}

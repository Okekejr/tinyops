'use client';

import { useEffect, useState } from 'react';
import { Shield, ShieldAlert, ChevronRight } from 'lucide-react';
import Link from 'next/link';
import { apiClient } from '@/lib/api-client';
import { Skeleton } from '@/components/ui/skeleton';
import { InlineError } from '@/components/ui/inline-error';
import { formatErrorForUser } from '@/lib/format-error';
import { cn } from '@/lib/utils';

interface AuditHealth {
  status: 'healthy' | 'degraded';
  totalEvents: number;
  failedCount: number;
  coverage: number;
  period: string;
}

export function AuditHealthCard() {
  const [health, setHealth] = useState<AuditHealth | null>(null);
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState<string | null>(null);

  const loadHealth = () => {
    setLoading(true);
    setFetchError(null);
    apiClient.getAuditHealth()
      .then(setHealth)
      .catch((e) => { setFetchError(formatErrorForUser(e)); })
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    loadHealth();
  }, []);

  if (loading) {
    return (
      <div className="rounded-xl border border-edge bg-surface-secondary p-5">
        <Skeleton className="h-5 w-40 mb-3" />
        <Skeleton className="h-4 w-64 mb-2" />
        <Skeleton className="h-2 w-full" />
      </div>
    );
  }

  if (fetchError) {
    return (
      <div className="rounded-xl border border-edge bg-surface-secondary p-5">
        <InlineError message="Unable to load audit health" onRetry={loadHealth} className="py-6" />
      </div>
    );
  }

  if (!health) return null;

  const isHealthy = health.status === 'healthy';

  return (
    <div className="rounded-xl border border-edge bg-surface-secondary p-5">
      <div className="flex items-center gap-2 mb-3">
        {isHealthy ? (
          <Shield className="h-4 w-4 text-success" />
        ) : (
          <ShieldAlert className="h-4 w-4 text-warning" />
        )}
        <h3 className="text-sm font-medium text-content-primary">Audit Trail Health</h3>
      </div>

      <div className="flex items-center gap-2 mb-3">
        <div className={cn(
          'h-2 w-2 rounded-full',
          isHealthy ? 'bg-success' : 'bg-warning',
        )} />
        <span className="text-xs font-medium text-content-primary">
          {isHealthy ? 'Healthy' : 'Degraded'}
        </span>
        <span className="text-2xs text-content-tertiary ml-auto">
          Last {health.period}: {health.totalEvents.toLocaleString()} events
        </span>
      </div>

      {!isHealthy && (
        <Link
          href="/audit-log?tab=failed"
          className="flex items-center gap-1.5 text-2xs text-warning hover:text-warning/80 transition-colors mb-3"
        >
          {health.failedCount} event{health.failedCount !== 1 ? 's' : ''} failed to record — view details
          <ChevronRight className="h-3 w-3" />
        </Link>
      )}

      <div className="space-y-1">
        <div className="flex items-center justify-between">
          <span className="text-2xs text-content-tertiary">Event ingestion</span>
          <span className="text-2xs font-medium text-content-secondary">{health.coverage}%</span>
        </div>
        <div className="h-1.5 rounded-full bg-surface-tertiary overflow-hidden">
          <div
            className={cn(
              'h-full rounded-full transition-all duration-500',
              isHealthy ? 'bg-success' : 'bg-warning',
            )}
            style={{ width: `${health.coverage}%` }}
          />
        </div>
      </div>
    </div>
  );
}

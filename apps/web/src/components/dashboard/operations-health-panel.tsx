'use client';

import { useEffect, useRef, useState } from 'react';
import { Sheet } from '@/components/ui/sheet';
import { usePoll } from '@/hooks/use-poll';
import { apiClient } from '@/lib/api-client';
import { useOperationsHealth } from '@/contexts/operations-health-context';
import { StatusPulse } from '@/components/ui/status-pulse';
import { Skeleton } from '@/components/ui/skeleton';
import { gsap } from 'gsap';
import { toast } from 'sonner';
import { formatRelative } from '@/lib/format-time';
import { OperationGroupCard } from './operation-group-card';
import { ActiveOperationCard } from './active-operation-card';
import type { OperationsHealthDetail, FailedOperation } from '@tinyops/shared';

interface Props {
  onClose: () => void;
}

function groupByCategory(operations: FailedOperation[]) {
  const groups = new Map<string, { category: string; operations: FailedOperation[]; severity: 'critical' | 'warning' | 'info'; latestAt: string }>();
  for (const op of operations) {
    const existing = groups.get(op.category);
    if (existing) {
      existing.operations.push(op);
      if (op.severity === 'critical') existing.severity = 'critical';
      if (new Date(op.createdAt) > new Date(existing.latestAt)) existing.latestAt = op.createdAt;
    } else {
      groups.set(op.category, {
        category: op.category,
        operations: [op],
        severity: op.severity,
        latestAt: op.createdAt,
      });
    }
  }
  return Array.from(groups.values()).sort((a, b) => {
    const severityOrder = { critical: 0, warning: 1, info: 2 };
    return severityOrder[a.severity] - severityOrder[b.severity];
  });
}

export function OperationsHealthPanel({ onClose }: Props) {
  const { data: summary, refresh: refreshSummary } = useOperationsHealth();
  const [pollInterval, setPollInterval] = useState(60_000);
  const { data: detail, loading, refresh: refreshDetail } = usePoll<OperationsHealthDetail>(
    () => apiClient.getOperationsHealthDetail(),
    pollInterval,
  );

  useEffect(() => {
    const hasActive = (detail?.active?.length ?? 0) > 0;
    setPollInterval(hasActive ? 10_000 : 60_000);
  }, [detail?.active?.length]);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!listRef.current) return;
    const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced) return;

    const cards = listRef.current.querySelectorAll('[data-card]');
    if (cards.length === 0) return;
    gsap.fromTo(cards, { opacity: 0, x: 20 }, {
      opacity: 1, x: 0, duration: 0.3, stagger: 0.05, ease: 'power2.out',
    });
  }, [detail]);

  const handleRetry = async (id: string) => {
    try {
      const result = await apiClient.retryFailedOperation(id);
      refreshDetail();
      refreshSummary();
      return result;
    } catch {
      toast.error('Retry failed. Please try again later.');
      return { success: false, reason: 'network_error' };
    }
  };

  const handleDismiss = async (id: string) => {
    try {
      await apiClient.dismissFailedOperation(id);
      refreshDetail();
      refreshSummary();
    } catch {
      toast.error('Could not dismiss. Please try again.');
    }
  };

  const grouped = groupByCategory(detail?.open ?? []);

  return (
    <Sheet open onClose={onClose} title="Operations Health" width="max-w-[440px]">
      <div className="flex items-center gap-3 mb-6">
        <StatusPulse
          status={summary?.status === 'critical' ? 'critical' : summary?.status === 'degraded' ? 'warning' : 'active'}
        />
        <span className="text-sm text-content-primary font-medium">
          {summary?.openCount ?? 0} {summary?.openCount === 1 ? 'issue needs' : 'issues need'} attention
        </span>
      </div>

      {summary?.integrationHealth.map(ih => (
        <div key={ih.provider} className="flex items-center justify-between px-3 py-2 mb-4 rounded-md bg-surface-secondary">
          <span className="text-xs text-content-secondary capitalize">{ih.provider}</span>
          <span className="text-2xs text-content-tertiary">
            {ih.status === 'connected' && ih.lastSuccessAt
              ? `Last action ${formatRelative(ih.lastSuccessAt)}`
              : ih.status === 'stale' ? 'No recent activity'
              : 'Unknown'}
          </span>
        </div>
      ))}

      {detail?.active && detail.active.length > 0 && (
        <div className="mb-6">
          <span className="text-2xs text-content-tertiary uppercase tracking-wider font-medium">
            Active operations
          </span>
          <div className="mt-2 space-y-2">
            {detail.active.map((op) => (
              <ActiveOperationCard key={op.id} operation={op} />
            ))}
          </div>
        </div>
      )}

      {loading && !detail && (
        <div className="space-y-3">
          <Skeleton className="h-24 w-full rounded-lg" />
          <Skeleton className="h-24 w-full rounded-lg" />
        </div>
      )}

      {!loading && grouped.length === 0 && (detail?.active?.length ?? 0) === 0 && (
        <div className="py-8 text-center">
          <p className="text-xs text-content-tertiary">
            All operations are running smoothly.
          </p>
        </div>
      )}

      <div ref={listRef} className="space-y-3">
        {grouped.map(group => (
          <OperationGroupCard
            key={group.category}
            group={group}
            onRetry={handleRetry}
            onDismiss={handleDismiss}
          />
        ))}
      </div>

      {detail?.recentResolved && detail.recentResolved.length > 0 && (
        <div className="mt-6 pt-4 border-t border-edge">
          <span className="text-2xs text-content-tertiary uppercase tracking-wider">
            Resolved today
          </span>
          <div className="mt-2 space-y-1.5">
            {detail.recentResolved.map(op => (
              <div key={op.id} className="flex items-center gap-2 text-xs text-content-tertiary">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                <span className="truncate flex-1">{op.title}</span>
                <span className="text-2xs shrink-0">{formatRelative(op.resolvedAt!)}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </Sheet>
  );
}

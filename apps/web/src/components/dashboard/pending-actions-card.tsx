'use client';

import { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { AlertTriangle, CheckCircle2, RotateCw, ArrowRight } from 'lucide-react';
import { apiClient } from '@/lib/api-client';
import { formatRelativeTime } from '@/lib/format-relative-time';
import { Skeleton } from '@/components/ui/skeleton';
import type { ApprovalSummary } from '@tinyops/shared';

export function PendingActionsCard() {
  const [approvals, setApprovals] = useState<ApprovalSummary[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState(false);

  const fetchApprovals = useCallback(() => {
    setLoading(true);
    setFetchError(false);
    apiClient
      .getApprovals('pending')
      .then((res) => {
        setApprovals(res.data.slice(0, 3));
        setTotalCount(res.data.length);
      })
      .catch(() => {
        setFetchError(true);
      })
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    fetchApprovals();
  }, [fetchApprovals]);

  return (
    <div
      className="rounded-xl border border-edge bg-surface-secondary p-5"
      data-pending-actions
    >
      <h3 className="text-sm font-medium text-content-primary mb-4">Pending Actions</h3>

      {loading && (
        <div className="space-y-3">
          {[1, 2, 3].map((i) => (
            <div key={i} className="flex items-center gap-3 py-2">
              <div className="flex-1 space-y-1.5">
                <Skeleton className="h-3.5 w-32" />
                <Skeleton className="h-3 w-24" />
              </div>
              <div className="flex gap-1.5">
                <Skeleton className="h-7 w-7 rounded-md" />
                <Skeleton className="h-7 w-7 rounded-md" />
              </div>
            </div>
          ))}
        </div>
      )}

      {!loading && fetchError && (
        <div className="flex flex-col items-center gap-2 py-4">
          <AlertTriangle className="h-4 w-4 text-warning" />
          <p className="text-xs text-content-tertiary">Couldn&apos;t load approvals</p>
          <button
            onClick={fetchApprovals}
            className="flex items-center gap-1 text-xs text-accent hover:text-accent-muted transition-colors"
          >
            <RotateCw className="h-3 w-3" />
            Retry
          </button>
        </div>
      )}

      {!loading && !fetchError && approvals.length === 0 && (
        <div className="flex flex-col items-center gap-2 py-6">
          <CheckCircle2 className="h-5 w-5 text-success" />
          <p className="text-xs text-content-tertiary">All clear. No pending approvals.</p>
        </div>
      )}

      {!loading && !fetchError && approvals.length > 0 && (
        <>
          <div className="space-y-1">
            {approvals.map((approval) => (
              <Link
                key={approval.id}
                href={`/approvals?id=${approval.id}`}
                className="flex items-center gap-3 py-2 px-2 rounded-lg hover:bg-surface-tertiary/50 transition-colors"
              >
                <div className="flex-1 min-w-0">
                  <p className="text-xs text-content-primary truncate">
                    {approval.requestedBy ?? 'Unknown'}
                  </p>
                  <p className="text-2xs text-content-tertiary truncate">
                    {approval.ruleSnapshot?.name ?? 'Rule approval'} &middot;{' '}
                    {approval.createdAt ? formatRelativeTime(approval.createdAt) : ''}
                  </p>
                </div>
                <ArrowRight className="h-3.5 w-3.5 text-content-tertiary shrink-0" />
              </Link>
            ))}
          </div>

          {totalCount > 3 && (
            <Link
              href="/approvals"
              className="block text-center text-xs text-accent hover:text-accent-muted transition-colors mt-3 pt-3 border-t border-edge/30"
            >
              View all ({totalCount})
            </Link>
          )}
        </>
      )}
    </div>
  );
}

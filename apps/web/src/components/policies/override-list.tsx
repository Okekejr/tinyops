'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { Clock, Check, X, AlertTriangle, Loader2, Shield } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { TableSkeleton } from '@/components/ui/skeleton';
import { apiClient } from '@/lib/api-client';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';
import { formatErrorForUser } from '@/lib/format-error';

interface Override {
  id: string;
  orgId: string;
  policyId: string;
  evaluationId: string;
  repo: string;
  prNumber: number;
  sha: string;
  requestedBy: string;
  requestReason: string;
  status: string;
  approvedBy: string | null;
  approvalReason: string | null;
  expiresAt: string;
  createdAt: string;
  resolvedAt: string | null;
}

interface OverrideListProps {
  policyId: string;
  canApprove: boolean;
  currentUserId?: string;
}

type ListState = 'loading' | 'error' | 'empty' | 'data';
type RowAction = { id: string; type: 'approve' | 'deny' } | null;
type Confirming = { id: string; type: 'approve' | 'deny' } | null;

function formatTimeRemaining(expiresAt: string): string {
  const diff = new Date(expiresAt).getTime() - Date.now();
  if (diff <= 0) return 'Expired';
  const hours = Math.floor(diff / (1000 * 60 * 60));
  if (hours >= 24) return `${Math.floor(hours / 24)}d ${hours % 24}h remaining`;
  if (hours > 0) return `${hours}h remaining`;
  return `${Math.floor(diff / (1000 * 60))}m remaining`;
}

function formatRelativeTime(value: string): string {
  const diff = Date.now() - new Date(value).getTime();
  const minutes = Math.floor(diff / 60000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

function isExpired(expiresAt: string): boolean {
  return new Date(expiresAt).getTime() <= Date.now();
}

export function OverrideList({ policyId, canApprove, currentUserId }: OverrideListProps) {
  const [overrides, setOverrides] = useState<Override[]>([]);
  const [listState, setListState] = useState<ListState>('loading');
  const [rowAction, setRowAction] = useState<RowAction>(null);
  const [confirming, setConfirming] = useState<Confirming>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);

  const fetchOverrides = useCallback(async () => {
    try {
      const data = await apiClient.getOverridesByPolicy(policyId) as Override[];
      setOverrides(data);
      setListState(data.length === 0 ? 'empty' : 'data');
    } catch {
      setListState('error');
    }
  }, [policyId]);

  useEffect(() => {
    fetchOverrides();
  }, [fetchOverrides]);

  useEffect(() => {
    if (confirming && confirmRef.current) {
      confirmRef.current.focus();
    }
  }, [confirming]);

  useEffect(() => {
    if (!confirming) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setConfirming(null);
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [confirming]);

  const handleAction = async (overrideId: string, type: 'approve' | 'deny') => {
    setRowAction({ id: overrideId, type });
    setConfirming(null);
    const override = overrides.find((o) => o.id === overrideId);
    try {
      if (type === 'approve') {
        await apiClient.approveOverride(overrideId);
        toast.success(`Override approved — commit status updated for ${override?.repo}#${override?.prNumber}`);
      } else {
        await apiClient.denyOverride(overrideId);
        toast.success(`Override denied for ${override?.repo}#${override?.prNumber}`);
      }
      await fetchOverrides();
    } catch (e) {
      toast.error(formatErrorForUser(e));
    } finally {
      setRowAction(null);
    }
  };

  if (listState === 'loading') {
    return <TableSkeleton rows={3} />;
  }

  if (listState === 'error') {
    return (
      <div className="rounded-lg border border-edge bg-surface-secondary/30 p-4 text-center">
        <p className="text-xs text-content-tertiary">Failed to load overrides.</p>
        <button
          onClick={() => { setListState('loading'); fetchOverrides(); }}
          className="text-xs text-accent hover:text-accent-muted mt-1"
        >
          Retry
        </button>
      </div>
    );
  }

  if (listState === 'empty') {
    return (
      <div className="rounded-lg border border-edge bg-surface-secondary/30 p-6 text-center">
        <Shield className="h-6 w-6 text-content-tertiary mx-auto mb-2" />
        <p className="text-xs text-content-tertiary">
          No override requests for this policy. Team members can request overrides when a blocking policy prevents their PR from merging.
        </p>
      </div>
    );
  }

  return (
    <div aria-live="polite">
      <table className="w-full">
        <thead>
          <tr className="text-left text-2xs text-content-tertiary uppercase tracking-wide">
            <th className="pb-2 font-medium">PR</th>
            <th className="pb-2 font-medium">Reason</th>
            <th className="pb-2 font-medium">Status</th>
            <th className="pb-2 font-medium">Time</th>
            <th className="pb-2 font-medium text-right">Actions</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-edge">
          {overrides.map((override) => {
            const pending = override.status === 'pending';
            const expired = pending && isExpired(override.expiresAt);
            const isSelf = override.requestedBy === currentUserId;
            const isActioning = rowAction?.id === override.id;
            const isConfirming = confirming?.id === override.id;
            const showActions = canApprove && pending && !expired && !isSelf;

            return (
              <tr
                key={override.id}
                className={cn(
                  'transition-colors',
                  pending && !expired ? 'bg-warning/[0.03]' : '',
                  pending && expired ? 'opacity-60' : '',
                  override.status === 'approved' ? 'bg-success/[0.03]' : '',
                  override.status === 'denied' ? 'opacity-60' : '',
                )}
              >
                <td className="py-3 pr-3">
                  <span className="text-xs font-medium text-content-primary">
                    {override.repo}#{override.prNumber}
                  </span>
                </td>
                <td className="py-3 pr-3 max-w-[200px]">
                  <p className="text-2xs text-content-secondary truncate" title={override.requestReason}>
                    &ldquo;{override.requestReason}&rdquo;
                  </p>
                </td>
                <td className="py-3 pr-3">
                  <span className={cn(
                    'inline-flex items-center rounded-full px-1.5 py-0.5 text-[10px] font-medium uppercase',
                    pending && !expired ? 'bg-warning/10 text-warning' : '',
                    pending && expired ? 'bg-surface-tertiary text-content-tertiary' : '',
                    override.status === 'approved' ? 'bg-success/10 text-success' : '',
                    override.status === 'denied' ? 'bg-surface-tertiary text-content-tertiary' : '',
                  )} role="status">
                    {pending && expired ? 'Expired' : override.status}
                  </span>
                </td>
                <td className="py-3 pr-3">
                  <div className="flex flex-col gap-0.5 text-2xs text-content-tertiary">
                    <span>{formatRelativeTime(override.createdAt)}</span>
                    {pending && !expired && (
                      <span className="flex items-center gap-1">
                        <Clock className="h-3 w-3" />
                        {formatTimeRemaining(override.expiresAt)}
                      </span>
                    )}
                  </div>
                </td>
                <td className="py-3 text-right">
                  {showActions && !isConfirming && (
                    <div className="flex items-center justify-end gap-2">
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setConfirming({ id: override.id, type: 'deny' })}
                        disabled={!!isActioning}
                        aria-label={`Deny override for ${override.repo}#${override.prNumber}`}
                      >
                        <X className="h-3.5 w-3.5" />
                        Deny
                      </Button>
                      <Button
                        size="sm"
                        onClick={() => setConfirming({ id: override.id, type: 'approve' })}
                        disabled={!!isActioning}
                        aria-label={`Approve override for ${override.repo}#${override.prNumber}`}
                      >
                        <Check className="h-3.5 w-3.5" />
                        Approve
                      </Button>
                    </div>
                  )}

                  {isConfirming && (
                    <div className="flex items-center justify-end gap-2">
                      <span className="text-2xs text-content-tertiary">
                        {confirming.type === 'approve'
                          ? `Approve override for ${override.repo}#${override.prNumber}?`
                          : `Deny override for ${override.repo}#${override.prNumber}?`}
                      </span>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setConfirming(null)}
                        disabled={!!isActioning}
                      >
                        Cancel
                      </Button>
                      <Button
                        size="sm"
                        variant={confirming.type === 'deny' ? 'danger' : 'primary'}
                        ref={confirmRef}
                        onClick={() => handleAction(override.id, confirming.type)}
                        disabled={!!isActioning}
                      >
                        {isActioning ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Check className="h-3.5 w-3.5" />
                        )}
                        {isActioning
                          ? (confirming.type === 'approve' ? 'Approving…' : 'Denying…')
                          : 'Confirm'}
                      </Button>
                    </div>
                  )}

                  {canApprove && pending && !expired && isSelf && (
                    <span className="text-2xs text-content-tertiary italic" title="You cannot approve your own override request">
                      Your request
                    </span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {!canApprove && overrides.some((o) => o.status === 'pending') && (
        <p className="text-2xs text-content-tertiary mt-3">
          Only admins can approve or deny override requests
        </p>
      )}
    </div>
  );
}

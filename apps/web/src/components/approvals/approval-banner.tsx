'use client';

import { useState } from 'react';
import { Clock, Check, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Avatar } from '@/components/ui/avatar';
import { apiClient } from '@/lib/api-client';
import { toast } from 'sonner';
import { showErrorToast } from '@/lib/error-toast';
import { formatError } from '@/lib/format-error';

interface ApprovalBannerProps {
  approval: {
    id: string;
    status: string;
    actionType: string;
    notes?: string | null;
    expiresAt: string;
    requestedBy: string;
    createdAt: string;
  };
  requesterName?: string;
  ruleName: string;
  canApprove: boolean;
  onResolved?: () => void;
}

function formatTimeRemaining(expiresAt: string): string {
  const diff = new Date(expiresAt).getTime() - Date.now();
  if (diff <= 0) return 'Expired';
  const hours = Math.floor(diff / (1000 * 60 * 60));
  if (hours >= 24) return `Expires in ${Math.floor(hours / 24)}d ${hours % 24}h`;
  if (hours > 0) return `Expires in ${hours}h`;
  return `Expires in ${Math.floor(diff / (1000 * 60))}m`;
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

export function ApprovalBanner({
  approval,
  requesterName,
  ruleName,
  canApprove,
  onResolved,
}: ApprovalBannerProps) {
  const [loading, setLoading] = useState<'approve' | 'deny' | null>(null);

  const handleApprove = async () => {
    setLoading('approve');
    try {
      const result = await apiClient.approveRequest(approval.id);
      if (result.status === 'approved_execution_failed') {
        toast.warning('Approved, but the action failed', {
          description: 'The triggered action could not complete.',
          duration: Infinity,
          action: {
            label: 'Retry',
            onClick: () => {
              toast.promise(
                apiClient.retryApprovalExecution(approval.id),
                {
                  loading: 'Retrying action...',
                  success: 'Action retried successfully',
                  error: (err) => formatError(err).message,
                },
              );
            },
          },
        });
        onResolved?.();
      } else {
        toast.success(`Rule ${ruleName} has been approved and enabled`);
        onResolved?.();
      }
    } catch (e) {
      showErrorToast(e);
    } finally {
      setLoading(null);
    }
  };

  const handleDeny = async () => {
    setLoading('deny');
    try {
      await apiClient.denyRequest(approval.id);
      toast.success('Request denied');
      onResolved?.();
    } catch (e) {
      showErrorToast(e);
    } finally {
      setLoading(null);
    }
  };

  return (
    <div
      className="rounded-xl border border-warning/30 bg-warning/[0.03] p-4 mb-6"
      aria-live="polite"
    >
      <div className="flex items-start gap-3">
        <div className="relative mt-0.5">
          <div className="h-2.5 w-2.5 rounded-full bg-warning" />
          <div className="absolute inset-0 rounded-full bg-warning/30 animate-ping" style={{ animationDuration: '3s' }} />
        </div>
        <div className="flex-1 min-w-0">
          <p className="text-sm font-medium text-content-primary">Pending Approval</p>
          <p className="text-xs text-content-tertiary mt-0.5">
            Requested by {requesterName ?? 'a team member'} — {formatRelativeTime(approval.createdAt)}
          </p>
          {approval.notes && (
            <p className="text-xs text-content-secondary mt-2 italic">&quot;{approval.notes}&quot;</p>
          )}
          <div className="flex items-center gap-3 mt-3">
            <span className="text-2xs text-content-tertiary flex items-center gap-1">
              <Clock className="h-3 w-3" />
              {formatTimeRemaining(approval.expiresAt)}
            </span>
          </div>
        </div>
        {canApprove && (
          <div className="flex items-center gap-2 shrink-0">
            <Button
              variant="ghost"
              size="sm"
              onClick={handleDeny}
              disabled={!!loading}
            >
              <X className="h-3.5 w-3.5" />
              {loading === 'deny' ? 'Denying…' : 'Deny'}
            </Button>
            <Button
              size="sm"
              onClick={handleApprove}
              disabled={!!loading}
            >
              <Check className="h-3.5 w-3.5" />
              {loading === 'approve' ? 'Approving…' : 'Approve'}
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

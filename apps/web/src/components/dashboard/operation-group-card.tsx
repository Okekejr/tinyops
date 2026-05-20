'use client';

import { useState } from 'react';
import { StatusPulse } from '@/components/ui/status-pulse';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Tooltip } from '@/components/ui/tooltip';
import { formatRelative } from '@/lib/format-time';
import { toast } from 'sonner';
import type { FailedOperation } from '@tinyops/shared';

const CATEGORY_LABELS: Record<string, string> = {
  commit_status: 'Commit Status Failed',
  pr_comment: 'PR Comment Failed',
  email_notification: 'Email Delivery Issues',
  execution_notification: 'Notification Failed',
  recovery: 'Recovery Blocked',
  security_alert: 'Security Alert Delivery Failed',
  rate_limiting_fallback: 'Rate Limiting on Backup',
};

const CATEGORY_DESCRIPTIONS: Record<string, string> = {
  commit_status: 'GitHub check status could not be posted to the PR.',
  pr_comment: 'A policy comment could not be posted to the PR.',
  email_notification: 'Alert emails failed to deliver to recipients.',
  execution_notification: 'Execution limit notification could not be sent.',
  recovery: 'Auto-recovery failed. Manual action may be required.',
  security_alert: 'A security alert email could not reach recipients. The alert is still in your notification center.',
  rate_limiting_fallback: 'API rate limiting is using a backup system. Your requests are still processed normally, but response times may be slightly longer.',
};

interface GroupedOps {
  category: string;
  operations: FailedOperation[];
  severity: 'critical' | 'warning' | 'info';
  latestAt: string;
}

interface Props {
  group: GroupedOps;
  onRetry: (id: string) => Promise<{ success: boolean; reason?: string }>;
  onDismiss: (id: string) => Promise<void>;
}

export function OperationGroupCard({ group, onRetry, onDismiss }: Props) {
  const [retrying, setRetrying] = useState(false);
  const [dismissing, setDismissing] = useState(false);
  const [confirmDismiss, setConfirmDismiss] = useState(false);

  const pulseStatus = group.severity === 'critical' ? 'critical' : 'warning';
  const hasRetryable = group.operations.some(op => op.retryable === 'yes');

  const handleRetryAll = async () => {
    setRetrying(true);
    const retryable = group.operations.filter(o => o.retryable === 'yes');
    const results = await Promise.allSettled(retryable.map(op => onRetry(op.id)));
    const succeeded = results.filter(r => r.status === 'fulfilled' && r.value.success).length;
    const failed = retryable.length - succeeded;
    if (succeeded > 0 && failed === 0) {
      toast.success(`${succeeded} ${succeeded === 1 ? 'operation' : 'operations'} retried successfully`);
    } else if (succeeded > 0 && failed > 0) {
      toast.warning(`${succeeded} succeeded, ${failed} still failing`);
    } else if (failed > 0) {
      const maxed = results.filter(r => r.status === 'fulfilled' && r.value.reason === 'max_retries_exceeded').length;
      if (maxed > 0) {
        toast.error(`${maxed} ${maxed === 1 ? 'operation has' : 'operations have'} reached the retry limit`);
      } else {
        toast.error('Retry failed. The service may still be unreachable.');
      }
    }
    setRetrying(false);
  };

  const handleDismissAll = async () => {
    setDismissing(true);
    await Promise.allSettled(group.operations.map(op => onDismiss(op.id)));
    setDismissing(false);
    setConfirmDismiss(false);
  };

  return (
    <div data-card className="p-3 rounded-lg border border-edge bg-surface-secondary">
      <div className="flex items-start justify-between">
        <div className="flex items-center gap-2">
          <StatusPulse status={pulseStatus} size="sm" />
          <span className="text-xs font-medium text-content-primary">
            {CATEGORY_LABELS[group.category] ?? group.category}
          </span>
          <Badge variant={group.severity === 'critical' ? 'danger' : 'warning'} size="sm">
            {group.operations.length}
          </Badge>
        </div>
      </div>

      <p className="mt-1.5 text-2xs text-content-tertiary ml-5">
        {CATEGORY_DESCRIPTIONS[group.category] ?? ''} Last: {formatRelative(group.latestAt)}
      </p>

      <div className="mt-3 flex items-center gap-2 ml-5">
        {hasRetryable && (
          <Tooltip content="Retry all failed operations in this group">
            <Button
              size="sm"
              variant="secondary"
              onClick={handleRetryAll}
              loading={retrying}
            >
              Retry All
            </Button>
          </Tooltip>
        )}
        {!confirmDismiss ? (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => setConfirmDismiss(true)}
          >
            Dismiss
          </Button>
        ) : (
          <Button
            size="sm"
            variant="ghost"
            className="text-danger"
            onClick={handleDismissAll}
            loading={dismissing}
          >
            Confirm dismiss?
          </Button>
        )}
      </div>
    </div>
  );
}
